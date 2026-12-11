// Staff page: upcoming bookings. Open /api/bookings?key=<ADMIN_KEY>
import { allBookings, usingGoogle } from '../lib/db.js';
import { todayPK, fmt12, DAY_NAMES, dayOf } from '../lib/clinic.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  const admin = process.env.ADMIN_KEY;
  if (!admin || String(req.query?.key || '') !== admin) return res.status(401).send('Not allowed');

  const rows = await allBookings(todayPK());
  if (req.query?.format === 'json') return res.status(200).json(rows);

  const tr = rows.map(b => `<tr><td>${esc(DAY_NAMES[dayOf(b.date)].slice(0, 3))} ${esc(b.date)}</td><td>${esc(fmt12(b.hhmm))}</td>
    <td>${esc(b.doctorName)}</td><td>${esc(b.name)}</td><td>${esc(b.phone)}</td><td><code>${esc(b.ref)}</code></td></tr>`).join('');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.status(200).send(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CareWell · Upcoming bookings</title><style>
body{font-family:Inter,system-ui,sans-serif;margin:0;background:#eef2ee;color:#17241d}main{max-width:980px;margin:0 auto;padding:40px 20px}
h1{font-size:34px;letter-spacing:-.03em;margin:0 0 6px}p{color:#6a766f;margin:0 0 24px}
table{width:100%;border-collapse:collapse;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 0 0 1px #dfe5e1}
th,td{text-align:left;padding:13px 16px;border-bottom:1px solid #e8ede9;font-size:14.5px}th{background:#1f4d3a;color:#fff;font-weight:600}
tr:last-child td{border-bottom:0}code{background:#dfe9e2;padding:2px 6px;border-radius:6px}.empty{padding:28px;text-align:center;color:#6a766f}
</style></head><body><main><h1>Upcoming bookings</h1><p>${rows.length} booking(s) from today · ${usingGoogle() ? 'from Google Sheet (website + WhatsApp)' : 'website bookings'} · refresh to update</p>
<table><thead><tr><th>Date</th><th>Time</th><th>Doctor</th><th>Patient</th><th>Phone</th><th>Ref</th></tr></thead>
<tbody>${tr || '<tr><td class="empty" colspan="6">No upcoming bookings yet.</td></tr>'}</tbody></table></main></body></html>`);
}
