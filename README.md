# MindCare — AI-Powered Mental Healthcare Awareness & Helpline Directory

**Developed by Kishor M V**

MindCare is a full-stack mental healthcare awareness, verified doctor & helpline directory, live GPS hospital finder, appointment management, and AI-assisted wellness platform built with Next.js, TypeScript, Tailwind CSS, Supabase PostgreSQL (with Row Level Security), OpenStreetMap/Leaflet, and Google Gemini AI.

---

## Core Modules & Pages

- **Public & Awareness Pages**: Home (`/`), About MindCare (`/about`), Mental Health Awareness Center (`/awareness`), Educational Articles (`/resources`), FAQ (`/faq`), Contact Us (`/contact`), Terms (`/legal/terms`), Privacy Policy (`/legal/privacy`)
- **Emergency & Directory**: Emergency Support (`/emergency`), Verified Helpline Directory (`/helplines`), Live GPS Hospital Finder (`/hospitals`), Doctor Directory (`/doctors`), Doctor Profile (`/doctors/[id]`), Atomic Appointment Booking (`/appointments/book`)
- **Role Dashboards & Auth**: Login (`/auth/login`), Registration (`/auth/register`), Forgot Password (`/auth/forgot-password`), Patient Dashboard (`/dashboard/patient`), Doctor Dashboard (`/dashboard/doctor`), Admin Dashboard (`/dashboard/admin`), User Profile (`/profile`), Notifications (`/notifications`), Privacy & Consent Settings (`/settings/privacy`)
- **Wellness & Community**: Mood Tracker (`/wellness/mood`), Private Journal (`/wellness/journal`), Daily Wellness Planner (`/wellness/planner`), Relaxation Room (`/wellness/relaxation`), Anonymous Community Support (`/community`)
- **AI Wellness Center (Safety-Guarded)**: Hub (`/ai-wellness`), AI Chatbot (`/ai-wellness/chatbot`), AI Voice Wellness Assessment (`/ai-wellness/voice-assessment`), Personal AI Wellness Twin (`/ai-wellness/wellness-twin`), AI CBT Learning Companion (`/ai-wellness/cbt`), Consultation Preparation Assistant (`/ai-wellness/consultation-prep`), Knowledge Assistant (`/ai-wellness/knowledge`)

---

## 1. Local Installation

```bash
npm install --legacy-peer-deps
cp .env.example .env.local
```

---

## 2. Supabase Setup Instructions

1. Create a new project at [supabase.com](https://supabase.com).
2. Open the **SQL Editor** in Supabase and run the migrations in order:
   1. `supabase/migrations/001_initial_schema.sql` (34 tables, indexes, signup trigger)
   2. `supabase/migrations/002_rls_policies.sql` (strict Row Level Security policies)
   3. `supabase/migrations/003_atomic_booking.sql` (atomic double-booking prevention RPCs)
   4. `supabase/migrations/004_security_and_helpers.sql` (privilege-escalation protection triggers & support reaction RPC)
   5. `supabase/migrations/005_pg_cron_reminders.sql` (30-minute appointment reminders via Supabase `pg_cron` / `pg_net`)
   6. `supabase/migrations/006_workflow_sms_cbt_realtime.sql` (Pending/Accepted/Rejected appointment workflow, doctor-patient RLS, CBT progress, Realtime)
   7. `supabase/migrations/007_chatbot_medical_records_and_ramaiah.sql` (`chatbot_conversations`, `chatbot_messages`, `medical_records`, Ramaiah Memorial Hospital Bengaluru seed)
   8. `supabase/seed.sql` (verified India helplines, public hospitals, educational articles)
3. Copy your Project URL, `anon` key, and `service_role` key into `.env.local`:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
4. To create an Admin user, register normally and run in Supabase SQL Editor:
   ```sql
   UPDATE public.profiles SET role = 'admin' WHERE email = 'your-admin-email@example.com';
   ```

---

## 3. Google Gemini AI Setup Instructions

1. Obtain an API key from [Google AI Studio](https://aistudio.google.com/).
2. Set in `.env.local`:
   ```env
   GEMINI_API_KEY=your-key
   GEMINI_MODEL=gemini-2.5-flash
   ```
3. All AI requests run strictly on the server (`/api/ai/chat`) with deterministic crisis detection and non-diagnostic healthcare safety system rules.

---

## 4. SMS & Email Notifications Setup

- **SMS**: Set `SMS_PROVIDER=twilio` (with `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`) or `SMS_PROVIDER=msg91` (with `MSG91_AUTH_KEY`, `MSG91_SENDER_ID`, `MSG91_TEMPLATE_ID`).
- **Email**: Set `RESEND_API_KEY` and `EMAIL_FROM`.
- **24h & 1h Reminders (Vercel Free Hobby Compatible)**:
  - `vercel.json` runs `/api/appointments/reminders` once daily at `06:00 UTC` (`0 6 * * *`), compliant with Vercel Free Hobby plan limits.
  - For **30-minute** execution (for timely 1-hour appointment reminders), two free alternatives are included:
    1. **GitHub Actions** (`.github/workflows/appointment-reminders.yml`): Add GitHub Repository Secrets `MINDCARE_APP_URL` and `CRON_SECRET`.
    2. **Supabase `pg_cron`** (`supabase/migrations/005_pg_cron_reminders.sql`): Enable `pg_cron` (and optionally `pg_net`) in Supabase Database Extensions.

---

## 5. Maps & Hospital Discovery

- **Default (No Key Required)**: Uses browser `navigator.geolocation` + Leaflet + OpenStreetMap tiles + live Overpass API queries.
- **Optional Google Places**: Add `GOOGLE_MAPS_API_KEY` and set `NEXT_PUBLIC_MAP_PROVIDER=google`.

---

## 6. Quality Checks & Production Build

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

---

## 7. Deployment (Netlify & Vercel)

### Netlify
1. Connect your repository to Netlify (uses `netlify.toml` + `@netlify/plugin-nextjs`).
2. Add all variables from `.env.example` in **Netlify Site Settings → Environment Variables**, setting `NEXT_PUBLIC_APP_URL` to your `https://<your-site>.netlify.app` URL.
3. In **Supabase → Authentication → URL Configuration**, set **Site URL** to `https://<your-site>.netlify.app` and add `https://<your-site>.netlify.app/auth/callback` (and `http://localhost:3000/auth/callback` for local dev) to **Redirect URLs**.
4. Run `npm run test:db` locally once `.env.local` is configured to verify all live database operations.

### Vercel (Free Hobby Plan + GitHub + Supabase)
1. Push the project to GitHub (`node_modules/`, `.next/`, `.env*`, and `.vercel/` are excluded by `.gitignore`).
2. Import the GitHub repository in Vercel and deploy on the **Free Hobby Plan**.
3. Add these environment variables in **Vercel Project Settings → Environment Variables**:
   - **Required for Database & Auth**: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_APP_URL`
   - **Required for Cron Security**: `CRON_SECRET` (Vercel automatically sends `Authorization: Bearer <CRON_SECRET>` to daily cron endpoints)
   - **Required for AI Features**: `GEMINI_API_KEY`, `GEMINI_MODEL`
   - **Optional SMS / Email / Maps**: `SMS_PROVIDER`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` (or `MSG91_*`), `RESEND_API_KEY`, `EMAIL_FROM`, `GOOGLE_MAPS_API_KEY`, `NEXT_PUBLIC_MAP_PROVIDER`
4. In **Supabase → Authentication → URL Configuration**, add `https://<your-vercel-domain>/auth/callback` to **Redirect URLs**.
5. For 30-minute reminder execution, add `MINDCARE_APP_URL` and `CRON_SECRET` to **GitHub → Settings → Secrets and variables → Actions** (or enable `pg_cron` + `pg_net` in Supabase).
