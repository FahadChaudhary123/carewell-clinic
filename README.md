# CareWell Clinic: AI Receptionist

An AI receptionist for a (fictional) family clinic in Lahore. Patients chat on the **website** or **WhatsApp**, in English, Urdu or Roman Urdu. The assistant answers questions, checks **real free slots**, **books and cancels appointments** in Google Calendar + Google Sheets, and sends emergencies straight to 1122.

**Live demo:** https://carewell-clinic-iota.vercel.app/

![CareWell website](docs/screenshot-desktop.png)

> CareWell Family Clinic is a demo. Names, numbers and the address are not real.

## What it does

- **Answers questions** about doctors, timings, fees and services, using only the clinic's own information.
- **Checks free slots** in Google Calendar and never guesses times.
- **Books appointments** after the patient confirms. The same slot can never be booked twice.
- **Lists and cancels bookings.** Cancelling needs both the phone number and the booking reference.
- **Reschedules** by booking the new slot first, then cancelling the old one.
- **Safety rules:** it never gives medical advice, and it answers emergency words with "call 1122".
- **Staff page** with all upcoming bookings, protected by a password.
- **n8n workflows** (in `/n8n`) for the same agent on Telegram/WhatsApp, daily reminders and human handoff.

## How it works

```
Website chat ─┐
              ├─► lib/agent.js  (Gemini + 4 tools) ─► lib/db.js ─► Google Calendar (slots)
WhatsApp ─────┘                                          └──────► Google Sheet (patients)
```

| File | What it does |
|---|---|
| `index.html` | The website and the chat widget (one file, no build step) |
| `api/chat.js` | Website chat endpoint + staff health checks |
| `api/whatsapp.js` | WhatsApp Cloud API webhook (signature check, duplicate check, 24h chat memory) |
| `api/bookings.js` | Staff bookings page |
| `lib/agent.js` | The AI agent: system prompt, tools, Gemini calls with model fallback and timeouts |
| `lib/clinic.js` | Clinic rules: doctors, days, hours, 20-minute slots, phone and time checks |
| `lib/gstore.js` | Bookings in Google Calendar + Google Sheets (service account) |
| `lib/store.js` | Fallback bookings store on Vercel Blob |
| `lib/db.js` | Picks Google when configured, otherwise Vercel Blob |
| `n8n/` | n8n workflow versions (Telegram, WhatsApp, reminders, staff handoff) |

## Run your own copy

1. Deploy this folder to **Vercel** (no build step needed).
2. Add the environment variables below in Vercel → Settings → Environment Variables.
3. **Google:** create a service account, enable the Calendar and Sheets APIs, share your calendar ("Make changes to events") and sheet (Editor) with the service account email. The sheet needs a tab named `Appointments` with these headers in row 1:
   `Booking ID | Patient Name | Phone | Doctor | Date | Time | Status | Chat ID | Booked At | Reminder Sent`
4. **WhatsApp (optional):** in your Meta app, set the webhook to `https://<your-site>/api/whatsapp`, use your `WHATSAPP_VERIFY_TOKEN`, and subscribe to `messages`.

### Environment variables

| Name | Needed for |
|---|---|
| `GEMINI_API_KEY` | The AI |
| `GEMINI_MODEL`, `GEMINI_FALLBACK_MODELS` | Which Gemini models to use (comma list for fallbacks) |
| `GEMINI_TIMEOUT_MS` | Give up on a slow model and try the next (default 20000) |
| `GOOGLE_SERVICE_ACCOUNT` | The whole service-account JSON key |
| `GOOGLE_CALENDAR_ID`, `GOOGLE_SHEET_ID` | Where bookings are saved |
| `ADMIN_KEY` | Password for the staff page and health checks |
| `BLOB_READ_WRITE_TOKEN` | Vercel Blob (fallback store + WhatsApp chat memory) |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET` | WhatsApp |

See `.env.example`. **Never commit real keys.**

### Health checks (staff only)

- `/api/chat?test=1` asks the AI one question.
- `/api/chat?test=3&key=ADMIN_KEY` checks the Google setup.
- `/api/chat?test=4&key=ADMIN_KEY` runs a speed test per model.
- `/api/whatsapp?test=1&key=ADMIN_KEY` checks the WhatsApp token and number.
- `/api/bookings?key=ADMIN_KEY` shows the staff bookings page.

## Built with

Vercel Functions · Google Gemini (function calling) · Google Calendar & Sheets APIs · WhatsApp Cloud API · Vercel Blob · n8n

Built by **[Mohammad Fahad Taj](https://fahad-taj-portfolio.vercel.app/)**.
