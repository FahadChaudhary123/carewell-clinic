// Booking storage on Vercel Blob (private store).
// Layout:
//   bookings/<date>/<doctorKey>/<HHMM>.json   one file per booked slot (cannot be created twice → no double booking)
//   phones/<03XXXXXXXXX>/<REF>.json           index so a patient can list/cancel their own bookings

import { put, get, del, list } from '@vercel/blob';

const OPT = { access: 'private', contentType: 'application/json', addRandomSuffix: false };

async function readJson(pathname) {
  const r = await get(pathname, { access: 'private', useCache: false });
  if (!r || r.statusCode !== 200) return null;
  return JSON.parse(await new Response(r.stream).text());
}

async function listAll(prefix) {
  const out = []; let cursor;
  do {
    const r = await list({ prefix, cursor, limit: 1000 });
    out.push(...r.blobs); cursor = r.hasMore ? r.cursor : undefined;
  } while (cursor);
  return out;
}

export async function bookedTimes(date, key) {
  const blobs = await listAll(`bookings/${date}/${key}/`);
  return blobs.map(b => b.pathname.split('/').pop().replace('.json', '')).map(t => `${t.slice(0, 2)}:${t.slice(2)}`);
}

// Returns { status: 'BOOKED' | 'TAKEN', ref }
export async function createBooking(b) {
  const path = `bookings/${b.date}/${b.key}/${b.hhmm.replace(':', '')}.json`;
  try {
    await put(path, JSON.stringify({ ...b, path }), { ...OPT, allowOverwrite: false });
  } catch (e) {
    if (/exist/i.test(String(e && e.message))) return { status: 'TAKEN' };
    throw e;
  }
  await put(`phones/${b.phone}/${b.ref}.json`, JSON.stringify({ path }), { ...OPT, allowOverwrite: true });
  return { status: 'BOOKED', ref: b.ref };
}

export async function bookingsForPhone(phone) {
  const idx = await listAll(`phones/${phone}/`);
  const out = [];
  for (const i of idx) {
    const ref = i.pathname.split('/').pop().replace('.json', '');
    const pointer = await readJson(i.pathname);
    const booking = pointer && await readJson(pointer.path);
    if (booking && booking.ref === ref) out.push(booking);
  }
  return out;
}

// Returns the cancelled booking, or null if this phone has no booking with that ref
export async function cancelBooking(phone, ref) {
  const pointerPath = `phones/${phone}/${ref}.json`;
  const pointer = await readJson(pointerPath);
  if (!pointer) return null;
  const booking = await readJson(pointer.path);
  await del(pointerPath);
  if (!booking || booking.ref !== ref) return null;
  await del(pointer.path);
  await put(`cancelled/${booking.date}/${ref}.json`, JSON.stringify({ ...booking, cancelledAt: new Date().toISOString() }), { ...OPT, allowOverwrite: true });
  return booking;
}

export async function allBookings(fromDate) {
  const blobs = await listAll('bookings/');
  const keep = blobs.filter(b => !fromDate || b.pathname.split('/')[1] >= fromDate);
  const rows = await Promise.all(keep.map(b => readJson(b.pathname)));
  return rows.filter(Boolean).sort((a, b) => (a.date + a.hhmm).localeCompare(b.date + b.hhmm));
}
