-- ==============================================================================
-- MindCare — 005 Appointment Reminders Scheduler (Supabase pg_cron + pg_net)
-- Replaces the 30-minute Vercel Cron schedule that is restricted to daily on
-- Vercel Free Hobby plans. Safe and idempotent to run in Supabase SQL Editor.
-- ==============================================================================

-- 1. In-DB idempotent reminder function (handles in-app notifications directly
--    in PostgreSQL with atomic reminder_24h_sent / reminder_1h_sent flags)
CREATE OR REPLACE FUNCTION public.dispatch_in_app_appointment_reminders()
RETURNS TABLE(sent_24h INTEGER, sent_1h INTEGER) AS $$
DECLARE
  v_24h INTEGER := 0;
  v_1h INTEGER := 0;
  r RECORD;
BEGIN
  FOR r IN
    SELECT
      a.id,
      a.booking_code,
      a.patient_id,
      a.reminder_24h_sent,
      a.reminder_1h_sent,
      s.slot_start,
      d.display_name AS doctor_name
    FROM public.appointments a
    JOIN public.appointment_slots s ON s.id = a.slot_id
    LEFT JOIN public.doctors d ON d.id = a.doctor_id
    WHERE a.status = 'confirmed'
      AND s.slot_start > NOW()
      AND s.slot_start <= NOW() + INTERVAL '24 hours'
  LOOP
    IF NOT r.reminder_24h_sent THEN
      UPDATE public.appointments
      SET reminder_24h_sent = TRUE
      WHERE id = r.id AND reminder_24h_sent = FALSE;

      IF FOUND THEN
        INSERT INTO public.notifications (user_id, title, message, type, channel, action_url)
        VALUES (
          r.patient_id,
          '24-Hour Reminder: ' || r.booking_code,
          'Reminder: You have a consultation with ' || COALESCE(r.doctor_name, 'your doctor') || ' within 24 hours.',
          'reminder',
          'in_app',
          '/dashboard/patient'
        );
        v_24h := v_24h + 1;
      END IF;
    END IF;

    IF NOT r.reminder_1h_sent AND r.slot_start <= NOW() + INTERVAL '1 hour' THEN
      UPDATE public.appointments
      SET reminder_1h_sent = TRUE
      WHERE id = r.id AND reminder_1h_sent = FALSE;

      IF FOUND THEN
        INSERT INTO public.notifications (user_id, title, message, type, channel, action_url)
        VALUES (
          r.patient_id,
          '1-Hour Reminder: ' || r.booking_code,
          'Your MindCare consultation with ' || COALESCE(r.doctor_name, 'your doctor') || ' starts within 1 hour.',
          'reminder',
          'in_app',
          '/dashboard/patient'
        );
        v_1h := v_1h + 1;
      END IF;
    END IF;
  END LOOP;

  RETURN QUERY SELECT v_24h, v_1h;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 2. Optional Supabase pg_cron + pg_net HTTP trigger (triggers Vercel API every 30 min
--    so SMS + Email + In-App reminders all fire on schedule).
--    To enable:
--      a) Enable "pg_cron" and "pg_net" in Supabase Dashboard -> Database -> Extensions
--      b) Store secrets in Supabase Vault:
--         SELECT vault.create_secret('https://your-mindcare-app.vercel.app', 'mindcare_app_url');
--         SELECT vault.create_secret('your-cron-secret', 'mindcare_cron_secret');
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    -- Remove prior schedule if re-running migration
    PERFORM cron.unschedule(jobid)
    FROM cron.job
    WHERE jobname = 'mindcare-appointment-reminders-30m';

    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net')
       AND EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'vault') THEN
      PERFORM cron.schedule(
        'mindcare-appointment-reminders-30m',
        '*/30 * * * *',
        $cmd$
        SELECT
          CASE
            WHEN (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'mindcare_app_url' LIMIT 1) IS NOT NULL
             AND (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'mindcare_cron_secret' LIMIT 1) IS NOT NULL
            THEN net.http_post(
              url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'mindcare_app_url' LIMIT 1) || '/api/appointments/reminders',
              headers := jsonb_build_object(
                'Content-Type', 'application/json',
                'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'mindcare_cron_secret' LIMIT 1)
              ),
              body := '{}'::jsonb
            )
            ELSE NULL
          END;
        $cmd$
      );
    ELSE
      -- Fallback: run in-app DB reminders every 30 minutes via pg_cron
      PERFORM cron.schedule(
        'mindcare-appointment-reminders-30m',
        '*/30 * * * *',
        'SELECT public.dispatch_in_app_appointment_reminders();'
      );
    END IF;
  END IF;
END $$;
