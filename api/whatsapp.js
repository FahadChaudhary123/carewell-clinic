// WhatsApp Cloud API webhook → CareWell AI receptionist (same agent and bookings as the website).
// Env: WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_VERIFY_TOKEN, WHATSAPP_APP_SECRET (signature check).
import crypto from 'node:crypto';
import { waitUntil } from '@vercel/functions';
import { put, get } from '@vercel/blob';
import { agent, modelsFromEnv } from '../lib/agent.js';

const GRAPH = `https://graph.facebook.com/${process.env.WHATSAPP_API_VERSION || 'v23.0'}`;
const OPT = { access: 'private', contentType: 'application/json', addRandomSuffix: false };
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest('hex');
// Values copied from Meta's pages can carry invisible characters (e.g. U+2069) — clean them.
const clean = v => String(v || '').replace(/[\s\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '');
const PHONE_ID = () => clean(process.env.WHATSAPP_PHONE_NUMBER_ID).replace(/\D/g, '');
const TOKEN = () => clean(process.env.WHATSAPP_TOKEN);
const SECRET = () => clean(process.env.WHATSAPP_APP_SECRET);
const mask = n => String(n).replace(/\d(?=\d{4})/g, '•');

async function graph(path, body) {
  const proof = SECRET() ? hmac(SECRET(), TOKEN()) : null;
  const url = `${GRAPH}/${path}${proof ? (path.includes('?') ? '&' : '?') + 'appsecret_proof=' + proof : ''}`;
  const r = await fetch(url, { method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${TOKEN()}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d?.error?.message || `HTTP ${r.status}`); e.code = d?.error?.code; e.status = r.status; throw e; }
  return d;
}

async function sendText(to, text) {
  const parts = String(text).match(/[\s\S]{1,4000}/g) || [''];
  for (const body of parts) {
    await graph(`${PHONE_ID()}/messages`, { messaging_product: 'whatsapp', to, type: 'text', text: { body, preview_url: false } });
  }
}

async function readJson(path) {
  try { const r = await get(path, { access: 'private', useCache: false }); return r && r.statusCode === 200 ? JSON.parse(await new Response(r.stream).text()) : null; }
  catch { return null; }
}

// Returns false if we already handled this message (WhatsApp sometimes delivers twice)
async function firstTime(id) {
  try { await put(`wa/seen/${id}.json`, '{}', { ...OPT, allowOverwrite: false }); return true; }
  catch (e) { return !/exist/i.test(String(e?.message)); }
}

async function handleMessage(msg, profileName) {
  const from = String(msg.from);
  if (!(await firstTime(msg.id))) return;
  graph(`${PHONE_ID()}/messages`, { messaging_product: 'whatsapp', status: 'read', message_id: msg.id }).catch(() => {});

  let text;
  if (msg.type === 'text') text = msg.text?.body;
  else if (msg.type === 'interactive') text = msg.interactive?.button_reply?.title || msg.interactive?.list_reply?.title;
  else if (msg.type === 'button') text = msg.button?.text;
  text = String(text || '').trim();
  if (!text) {
    await sendText(from, 'Sorry, I can only read text messages. Please type your question. For emergencies call 1122.');
    return;
  }

  const chatPath = `wa/chats/${from}.json`;
  const saved = await readJson(chatPath);
  const fresh = saved && Date.now() - saved.updated < 24 * 3600 * 1000;
  const history = fresh ? saved.turns : [];

  const local = from.startsWith('92') ? '0' + from.slice(2) : from;
  const note = `CHANNEL: WhatsApp. The patient's WhatsApp name is "${profileName || 'unknown'}" and their WhatsApp number is ${local}. When booking or looking up bookings, ask "Should I use your WhatsApp number ${local}?" instead of asking them to type a number. You may use *single asterisks* for bold.`;
  let reply;
  try {
    ({ output: reply } = await agent(text.slice(0, 500), history, process.env.GEMINI_API_KEY, modelsFromEnv(), [], note));
  } catch (e) {
    console.error('wa agent failed', e.message);
    reply = 'Sorry, I am having trouble right now. Please try again in a minute. For emergencies call 1122.';
  }
  try { await sendText(from, reply); console.log('wa reply sent to', mask(from)); }
  catch (e) { console.error('wa send failed', mask(from), e.code, e.message); }

  const turns = [...history, { role: 'user', text: text.slice(0, 1200) }, { role: 'model', text: String(reply).slice(0, 1200) }].slice(-16);
  await put(chatPath, JSON.stringify({ updated: Date.now(), turns }), { ...OPT, allowOverwrite: true }).catch(() => {});
}

export async function GET(request) {
  const p = new URL(request.url).searchParams;
  // 1) Meta webhook verification
  if (p.get('hub.mode') === 'subscribe') {
    const ok = clean(process.env.WHATSAPP_VERIFY_TOKEN) && clean(p.get('hub.verify_token')) === clean(process.env.WHATSAPP_VERIFY_TOKEN);
    return new Response(ok ? (p.get('hub.challenge') || '') : 'Forbidden', { status: ok ? 200 : 403 });
  }
  // 2) Staff-only setup check
  if (p.get('test') === '1' && process.env.ADMIN_KEY && p.get('key') === process.env.ADMIN_KEY) {
    const out = { settings: {} };
    for (const k of ['WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_VERIFY_TOKEN', 'WHATSAPP_APP_SECRET', 'GEMINI_API_KEY'])
      out.settings[k] = process.env[k] ? 'set' : 'MISSING';
    try {
      const d = await graph(`${PHONE_ID()}?fields=display_phone_number,verified_name,quality_rating`);
      out.phoneNumber = `ok: ${d.display_phone_number} (${d.verified_name})`;
      out.tokenAndSecret = SECRET() ? 'ok: token and app secret match' : 'token ok (app secret not set, so not checked)';
    } catch (e) { out.phoneNumber = `ERROR ${e.code || ''}: ${e.message}`; }
    return Response.json(out);
  }
  return Response.json({ ok: true, service: 'CareWell WhatsApp webhook' });
}

export async function POST(request) {
  const raw = await request.text();
  const secret = SECRET();
  if (secret) {
    const got = request.headers.get('x-hub-signature-256') || '';
    const want = 'sha256=' + hmac(secret, raw);
    if (got.length !== want.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want))) {
      console.warn('wa: bad signature, ignored');
      return new Response('Bad signature', { status: 401 });
    }
  }
  let body = {};
  try { body = JSON.parse(raw); } catch { return new Response('Bad JSON', { status: 400 }); }

  for (const entry of body.entry || []) {
    for (const change of entry.changes || []) {
      const v = change.value || {};
      if (v.metadata?.phone_number_id && PHONE_ID() && v.metadata.phone_number_id !== PHONE_ID()) continue;
      const name = v.contacts?.[0]?.profile?.name;
      for (const msg of v.messages || []) {
        console.log('wa message from', mask(msg.from), 'type', msg.type);
        waitUntil(handleMessage(msg, name).catch(e => console.error('wa handle error', e.message)));
      }
    }
  }
  return new Response('OK', { status: 200 });   // answer Meta fast; the reply is sent in the background
}
