// Booking storage on Google Calendar (slots) + Google Sheets (patient records).
// Same Calendar and Sheet format as the n8n WhatsApp/Telegram workflows, so both systems share bookings.
// Needs env: GOOGLE_SERVICE_ACCOUNT (JSON key), GOOGLE_CALENDAR_ID, GOOGLE_SHEET_ID.

import crypto from 'node:crypto';
import { DOCTORS, allSlots, fmt12, parseTime } from './clinic.js';

const TAB = 'Appointments';
const HEADERS = ['Booking ID', 'Patient Name', 'Phone', 'Doctor', 'Date', 'Time', 'Status', 'Chat ID', 'Booked At', 'Reminder Sent'];
const SCOPES = 'https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/spreadsheets';

export const googleConfigured = () =>
  !!(process.env.GOOGLE_SERVICE_ACCOUNT && process.env.GOOGLE_CALENDAR_ID && process.env.GOOGLE_SHEET_ID);

/* ---------- auth: service-account JWT → access token ---------- */
let cached = { token: null, exp: 0 };
function serviceAccount() {
  const raw = String(process.env.GOOGLE_SERVICE_ACCOUNT || '').trim();
  let sa;
  try { sa = JSON.parse(raw); } catch { throw new Error('GOOGLE_SERVICE_ACCOUNT is not valid JSON (paste the whole key file).'); }
  if (!sa.client_email || !sa.private_key) throw new Error('GOOGLE_SERVICE_ACCOUNT is missing client_email or private_key.');
  sa.private_key = sa.private_key.replace(/\\n/g, '\n');
  return sa;
}
export async function accessToken() {
  const now = Math.floor(Date.now() / 1000);
  if (cached.token && cached.exp > now + 60) return cached.token;
  const sa = serviceAccount();
  const b64u = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64u({ alg: 'RS256', typ: 'JWT' })}.${b64u({ iss: sa.client_email, scope: SCOPES, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(unsigned), sa.private_key).toString('base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new Error(`Google sign-in failed: ${d.error_description || d.error || r.status}`);
  cached = { token: d.access_token, exp: now + (d.expires_in || 3600) };
  return cached.token;
}

async function gapi(url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  if (r.status === 204) return {};
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(`Google API ${r.status}: ${d?.error?.message || r.statusText}`); e.status = r.status; throw e; }
  return d;
}

/* ---------- Calendar ---------- */
const CAL = () => `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(process.env.GOOGLE_CALENDAR_ID)}`;

async function dayEvents(date) {
  const q = new URLSearchParams({ timeMin: `${date}T00:00:00+05:00`, timeMax: `${date}T23:59:59+05:00`, singleEvents: 'true', orderBy: 'startTime', maxResults: '250' });
  const d = await gapi(`${CAL()}/events?${q}`);
  return (d.items || []).filter(e => e.status !== 'cancelled' && e.start?.dateTime);
}
const forDoctor = (events, key) => events.filter(e => String(e.summary || '').toLowerCase().includes(key));
const pkHHMM = iso => new Date(new Date(iso).getTime() + 5 * 3600000).toISOString().slice(11, 16);
const ms = (date, hhmm) => new Date(`${date}T${hhmm}:00+05:00`).getTime();

function takenSlots(events, key, date) {
  const busy = forDoctor(events, key).map(e => ({ s: new Date(e.start.dateTime).getTime(), e: new Date(e.end.dateTime).getTime() }));
  return allSlots(key, date).filter(t => busy.some(b => ms(date, t) < b.e && ms(date, t) + 20 * 60000 > b.s));
}

export async function bookedTimes(date, key) {
  return takenSlots(await dayEvents(date), key, date);
}

/* ---------- Sheets ---------- */
const SHEET = () => `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(process.env.GOOGLE_SHEET_ID)}`;
const colLetter = i => { let s = ''; i += 1; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };

async function readSheet() {
  const d = await gapi(`${SHEET()}/values/${encodeURIComponent(`${TAB}!A:Z`)}`);
  const rows = d.values || [];
  const headers = (rows[0] || []).map(h => String(h).trim());
  const col = name => headers.indexOf(name);
  const records = rows.slice(1).map((r, i) => {
    const o = { _row: i + 2 };
    headers.forEach((h, j) => { o[h] = r[j] ?? ''; });
    return o;
  });
  return { headers, col, records };
}

const last10 = p => String(p || '').replace(/\D/g, '').slice(-10);
const refOf = id => String(id || '').slice(-6).toUpperCase();

function toBooking(r) {
  const hhmm = parseTime(r['Time']) || '';
  const key = Object.keys(DOCTORS).find(k => String(r['Doctor']).toLowerCase().includes(k)) || '';
  return { ref: refOf(r['Booking ID']), eventId: r['Booking ID'], key, doctorName: r['Doctor'], date: String(r['Date']), hhmm,
    name: r['Patient Name'], phone: r['Phone'], status: r['Status'], _row: r._row };
}

/* ---------- booking API (same as the Blob store) ---------- */
// Returns { status: 'BOOKED' | 'TAKEN', ref }
export async function createBooking(b) {
  const before = await dayEvents(b.date);
  if (takenSlots(before, b.key, b.date).includes(b.hhmm)) return { status: 'TAKEN' };

  const startMs = ms(b.date, b.hhmm);
  const iso = t => new Date(t + 5 * 3600000).toISOString().slice(0, 19) + '+05:00';
  const chatId = '92' + last10(b.phone);
  const ev = await gapi(`${CAL()}/events`, { method: 'POST', body: JSON.stringify({
    summary: `${b.doctorName} - ${b.name}`,
    description: `Patient: ${b.name}\nPhone: ${b.phone}\nBooked by CareWell website assistant`,
    start: { dateTime: iso(startMs), timeZone: 'Asia/Karachi' },
    end: { dateTime: iso(startMs + 20 * 60000), timeZone: 'Asia/Karachi' },
    extendedProperties: { private: { phone: b.phone, source: 'website' } },
  }) });

  // Race check: if two people booked the same slot at the same moment, the earliest event wins.
  const clash = forDoctor(await dayEvents(b.date), b.key).filter(e => pkHHMM(e.start.dateTime) === b.hhmm)
    .sort((x, y) => String(x.created).localeCompare(String(y.created)) || String(x.id).localeCompare(String(y.id)));
  if (clash.length > 1 && clash[0].id !== ev.id) {
    await gapi(`${CAL()}/events/${encodeURIComponent(ev.id)}`, { method: 'DELETE' }).catch(() => {});
    return { status: 'TAKEN' };
  }

  const { headers } = await readSheet();
  const values = { 'Booking ID': ev.id, 'Patient Name': b.name, 'Phone': b.phone, 'Doctor': b.doctorName, 'Date': b.date,
    'Time': fmt12(b.hhmm), 'Status': 'Booked', 'Chat ID': chatId, 'Booked At': new Date().toISOString(), 'Reminder Sent': '' };
  const row = (headers.length ? headers : HEADERS).map(h => values[h] ?? '');
  await gapi(`${SHEET()}/values/${encodeURIComponent(`${TAB}!A:A`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    { method: 'POST', body: JSON.stringify({ values: [row] }) });
  return { status: 'BOOKED', ref: refOf(ev.id) };
}

export async function bookingsForPhone(phone) {
  const { records } = await readSheet();
  return records.filter(r => last10(r['Phone']) === last10(phone) && String(r['Status']).toLowerCase() === 'booked').map(toBooking);
}

export async function cancelBooking(phone, ref) {
  const { records, col } = await readSheet();
  const r = records.find(x => last10(x['Phone']) === last10(phone) && String(x['Status']).toLowerCase() === 'booked' && refOf(x['Booking ID']) === ref);
  if (!r) return null;
  await gapi(`${CAL()}/events/${encodeURIComponent(r['Booking ID'])}`, { method: 'DELETE' })
    .catch(e => { if (e.status !== 404 && e.status !== 410) throw e; });
  const c = col('Status');
  if (c >= 0) await gapi(`${SHEET()}/values/${encodeURIComponent(`${TAB}!${colLetter(c)}${r._row}`)}?valueInputOption=RAW`,
    { method: 'PUT', body: JSON.stringify({ values: [['Cancelled']] }) });
  return toBooking(r);
}

export async function allBookings(fromDate) {
  const { records } = await readSheet();
  return records.filter(r => String(r['Status']).toLowerCase() === 'booked' && (!fromDate || String(r['Date']) >= fromDate))
    .map(toBooking).sort((a, b) => (a.date + a.hhmm).localeCompare(b.date + b.hhmm));
}

/* ---------- setup check for staff ---------- */
export async function checkSetup() {
  const out = {};
  try { const sa = serviceAccount(); out.serviceAccount = sa.client_email; } catch (e) { out.serviceAccount = 'ERROR: ' + e.message; return out; }
  try { await accessToken(); out.googleSignIn = 'ok'; } catch (e) { out.googleSignIn = 'ERROR: ' + e.message; return out; }
  try { const c = await gapi(CAL()); out.calendar = `ok: "${c.summary}"`; } catch (e) { out.calendar = `ERROR: ${e.message} (share the calendar with the service account: "Make changes to events")`; }
  try {
    const meta = await gapi(`${SHEET()}?fields=properties.title,sheets.properties.title`);
    const tabs = (meta.sheets || []).map(s => s.properties.title);
    out.sheet = `ok: "${meta.properties?.title}"`;
    if (!tabs.includes(TAB)) out.sheetTab = `ERROR: no tab named "${TAB}". Tabs found: ${tabs.join(', ')}`;
    else {
      const { headers } = await readSheet();
      const missing = HEADERS.filter(h => !headers.includes(h));
      out.sheetTab = 'ok';
      out.headers = missing.length ? `ERROR: missing headers in row 1: ${missing.join(', ')}` : 'ok';
    }
  } catch (e) { out.sheet = `ERROR: ${e.message} (share the sheet with the service account as Editor)`; }
  return out;
}
