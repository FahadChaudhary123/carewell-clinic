// Website chat endpoint. The AI agent itself lives in lib/agent.js.
import { addDays, todayPK, dayOf } from '../lib/clinic.js';
import * as store from '../lib/db.js';
import { agent, runTool, modelsFromEnv } from '../lib/agent.js';

/* ---------------- HTTP handler ---------------- */
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const key = process.env.GEMINI_API_KEY;
  const models = modelsFromEnv();

  const staff = process.env.ADMIN_KEY && req.query?.key === process.env.ADMIN_KEY;
  if (req.method === 'GET' && String(req.query?.test || '') === '3' && staff) {
    return res.status(200).json({ storage: store.usingGoogle() ? 'google' : 'vercel-blob', google: await store.checkGoogleSetup() });
  }
  if (req.method === 'GET' && String(req.query?.test || '') === '4' && staff) {
    // Staff-only speed test: compare Gemini thinking levels on a simple and a tool-using question
    let mon = addDays(todayPK(), 1); while (dayOf(mon) !== 1) mon = addDays(mon, 1);
    const levels = String(req.query.levels || 'default').split(',');
    const only = req.query.model ? [String(req.query.model)] : models;
    const results = [];
    for (const thinking of levels) {
      for (const q of ['What is the fee of the skin doctor?', `Is Dr. Ayesha Khan free on ${mon}?`]) {
        const log = []; const t = Date.now();
        try {
          const { output, model } = await agent(q, [], key, only, log, '', { thinking });
          results.push({ thinking, q, totalMs: Date.now() - t, model, steps: log.map(l => l.failed ? `${l.failed} FAILED (${l.why}) ${l.ms}ms` : l.tool ? `${l.tool} ${l.ms}ms` : `gemini ${l.ms}ms`), answer: output.slice(0, 120) });
        } catch (e) { results.push({ thinking, q, totalMs: Date.now() - t, error: String(e.message).slice(0, 200), steps: log.map(l => l.failed ? `${l.failed} FAILED (${l.why}) ${l.ms}ms` : `${l.tool || 'gemini'} ${l.ms}ms`) }); }
      }
    }
    return res.status(200).json({ results });
  }
  if (req.method === 'GET' && String(req.query?.test || '') === '2' && process.env.ADMIN_KEY && req.query?.key === process.env.ADMIN_KEY) {
    // Staff-only self test: real storage + real Gemini tool calling
    let d = addDays(todayPK(), 50); while (dayOf(d) !== 6) d = addDays(d, 1);   // a Saturday ~7 weeks out
    const steps = [];
    const run = async (n, a) => steps.push({ tool: n, args: a, result: await runTool(n, a) });
    await run('book_appointment', { doctor: 'Dr. Sana Malik', date: d, time: '7:40 PM', name: 'Self Test', phone: '03009999999' });
    await run('book_appointment', { doctor: 'Dr. Sana Malik', date: d, time: '7:40 PM', name: 'Second Person', phone: '03008888888' });
    await run('check_free_slots', { doctor: 'Dr. Sana Malik', date: d });
    await run('my_appointments', { phone: '03009999999' });
    const ref = (steps[0].result.match(/ref: ([A-Z0-9]{6})/) || [])[1];
    await run('cancel_appointment', { phone: '03008888888', ref });
    await run('cancel_appointment', { phone: '03009999999', ref });
    await run('my_appointments', { phone: '03009999999' });
    const toolLog = [];
    let ai;
    try { ai = await agent(`Is Dr. Usman Ali free on ${addDays(d, -2)}?`, [], key, models, toolLog); }
    catch (e) { ai = { error: String(e.message).slice(0, 300) }; }
    return res.status(200).json({ storageUsed: store.usingGoogle() ? 'google' : 'vercel-blob', storage: steps, gemini: { ...ai, toolLog } });
  }
  if (req.method === 'GET') {
    if (String(req.query?.test || '') !== '1') return res.status(200).json({ ok: true, configured: !!key });
    try {
      const { output, model } = await agent('What are the clinic timings? Answer in one line.', [], key, models);
      return res.status(200).json({ output, model });
    } catch (e) { return res.status(502).json({ error: 'Assistant unavailable', detail: String(e.message).slice(0, 400) }); }
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!key) return res.status(500).json({ error: 'Server is not configured' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const message = String(body?.chatInput || '').trim().slice(0, 500);
  if (!message) return res.status(400).json({ error: 'Empty message' });

  try {
    const { output, model } = await agent(message, body?.history, key, models);
    return res.status(200).json({ output, model });
  } catch (e) {
    console.error('agent failed:', e.message);
    return res.status(502).json({ error: 'Assistant unavailable' });
  }
}
