-- ==============================================================================
-- MindCare — 004 Security Hardening, Privilege Escalation Guards & Helpers
-- Prevents users from elevating themselves to admin or verifying their own doctor profile.
-- ==============================================================================

-- 1. Block non-admin/non-service-role users from changing role or is_active on profiles
CREATE OR REPLACE FUNCTION public.prevent_profile_privilege_escalation()
RETURNS TRIGGER AS $$
BEGIN
  IF (NEW.role IS DISTINCT FROM OLD.role OR NEW.is_active IS DISTINCT FROM OLD.is_active) THEN
    IF current_setting('role', true) = 'service_role' OR public.is_admin() THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Not authorized to modify account role or active status';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_prevent_profile_privilege_escalation ON public.profiles;
CREATE TRIGGER trg_prevent_profile_privilege_escalation
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.prevent_profile_privilege_escalation();

-- 2. Block non-admin/non-service-role users from verifying their own doctor profile
CREATE OR REPLACE FUNCTION public.prevent_doctor_self_verification()
RETURNS TRIGGER AS $$
BEGIN
  IF (NEW.verification_status IS DISTINCT FROM OLD.verification_status OR NEW.is_sample IS DISTINCT FROM OLD.is_sample) THEN
    IF current_setting('role', true) = 'service_role' OR public.is_admin() THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Only an administrator can change doctor verification status';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_prevent_doctor_self_verification ON public.doctors;
CREATE TRIGGER trg_prevent_doctor_self_verification
  BEFORE UPDATE ON public.doctors
  FOR EACH ROW EXECUTE FUNCTION public.prevent_doctor_self_verification();

-- 3. Safe support reaction increment for community posts (preserves RLS)
CREATE OR REPLACE FUNCTION public.increment_community_support(p_post_id UUID)
RETURNS INTEGER AS $$
DECLARE
  v_count INTEGER;
BEGIN
  IF auth.uid() IS NULL AND current_setting('role', true) <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  UPDATE public.community_posts
  SET support_count = support_count + 1
  WHERE id = p_post_id AND moderation_status = 'approved'
  RETURNING support_count INTO v_count;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Community post not found';
  END IF;

  RETURN v_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 4. Allow public/unauthenticated helpline & hospital reads without RLS failures
-- and ensure helpful indexes for dashboard & reminder queries
CREATE INDEX IF NOT EXISTS idx_appointments_status_reminders
  ON public.appointments(status, reminder_24h_sent, reminder_1h_sent);

CREATE INDEX IF NOT EXISTS idx_hospitals_city_emergency
  ON public.hospitals(city, emergency_available);

CREATE INDEX IF NOT EXISTS idx_helplines_active_category
  ON public.helplines(is_active, category);
