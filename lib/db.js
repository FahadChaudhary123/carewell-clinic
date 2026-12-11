// Picks where bookings are saved: Google Calendar + Sheets when configured, otherwise Vercel Blob.
import * as blob from './store.js';
import * as google from './gstore.js';

export const usingGoogle = () => process.env.BOOKING_STORE !== 'blob' && google.googleConfigured();
const s = () => (usingGoogle() ? google : blob);

export const bookedTimes = (...a) => s().bookedTimes(...a);
export const createBooking = (...a) => s().createBooking(...a);
export const bookingsForPhone = (...a) => s().bookingsForPhone(...a);
export const cancelBooking = (...a) => s().cancelBooking(...a);
export const allBookings = (...a) => s().allBookings(...a);
export const checkGoogleSetup = () => google.checkSetup();
