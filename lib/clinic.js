// Clinic rules: doctors, hours, slot maths, input checks (Pakistan time, 20-minute slots)

export const DOCTORS = {
  ayesha: { name: 'Dr. Ayesha Khan', speciality: 'General Physician', days: [1, 2, 3, 4, 5, 6], start: '10:00', end: '14:00' },
  usman:  { name: 'Dr. Usman Ali',   speciality: 'Child Specialist',  days: [1, 3, 5],          start: '17:00', end: '21:00' },
  sana:   { name: 'Dr. Sana Malik',  speciality: 'Skin Specialist',   days: [2, 4, 6],          start: '16:00', end: '20:00' },
};
export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SLOT_MS = 20 * 60000;

export function findDoctor(text) {
  const t = String(text || '').toLowerCase();
  if (/ayesha|general|physician/.test(t)) return 'ayesha';
  if (/usman|child|pediatric|paediatric|bach/.test(t)) return 'usman';
  if (/sana|skin|derma/.test(t)) return 'sana';
  return null;
}

export const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) && !isNaN(new Date(`${d}T12:00:00+05:00`));
export const dayOf = date => new Date(`${date}T12:00:00+05:00`).getUTCDay();
const toMs = (date, hhmm) => new Date(`${date}T${hhmm}:00+05:00`).getTime();

export function todayPK() {
  return new Date(Date.now() + 5 * 3600000).toISOString().slice(0, 10);
}

export function fmt12(hhmm) {
  let [h, m] = hhmm.split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12;
  return `${h}:${String(m).padStart(2, '0')} ${ap}`;
}

// "10:40", "10:40 am", "6 pm", "18:00" -> "HH:MM" or null
export function parseTime(t) {
  const m = String(t || '').trim().toLowerCase().replace(/\./g, '').match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (!m) return null;
  let h = +m[1]; const min = +(m[2] || 0);
  if (m[3] === 'pm' && h < 12) h += 12;
  if (m[3] === 'am' && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

// 03001234567 / +92 300 1234567 / 3001234567 -> "03001234567" or null
export function normalPhone(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (d.startsWith('92')) d = '0' + d.slice(2);
  if (d.length === 10 && d.startsWith('3')) d = '0' + d;
  return /^03\d{9}$/.test(d) ? d : null;
}

// All slot start times "HH:MM" for a doctor on a date
export function allSlots(key, date) {
  const doc = DOCTORS[key]; const out = [];
  for (let t = toMs(date, doc.start); t + SLOT_MS <= toMs(date, doc.end); t += SLOT_MS) {
    out.push(new Date(t + 5 * 3600000).toISOString().slice(11, 16));
  }
  return out;
}

// Check doctor/day/time rules. Returns { ok, error, key, doc, date, hhmm }
export function checkSlot(doctor, date, time) {
  const key = findDoctor(doctor);
  if (!key) return { ok: false, error: 'Unknown doctor. Doctors: Dr. Ayesha Khan, Dr. Usman Ali, Dr. Sana Malik.' };
  const doc = DOCTORS[key];
  if (!isDate(date)) return { ok: false, error: 'Date must be YYYY-MM-DD.' };
  const dow = dayOf(date);
  if (!doc.days.includes(dow)) return { ok: false, error: `${doc.name} does not sit on ${DAY_NAMES[dow]}. Days: ${doc.days.map(d => DAY_NAMES[d]).join(', ')}.` };
  if (date > addDays(todayPK(), 60)) return { ok: false, error: 'Bookings are open for the next 60 days only.' };
  if (time === undefined) return { ok: true, key, doc, date };
  const hhmm = parseTime(time);
  if (!hhmm || !allSlots(key, date).includes(hhmm)) {
    return { ok: false, error: `${time} is not a valid slot. ${doc.name} sees patients ${fmt12(doc.start)} - ${fmt12(doc.end)} in 20-minute slots (e.g. ${fmt12(doc.start)}, ${fmt12(allSlots(key, date)[1])}).` };
  }
  if (toMs(date, hhmm) <= Date.now() + 15 * 60000) return { ok: false, error: 'That time has already passed or is too soon. Please choose a later slot.' };
  return { ok: true, key, doc, date, hhmm };
}

export function addDays(date, n) {
  const d = new Date(`${date}T12:00:00+05:00`); d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function isFuture(date, hhmm) {
  return toMs(date, hhmm) > Date.now();
}

export function newRef() {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = '';
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  for (const b of bytes) s += a[b % a.length];
  return s;
}
