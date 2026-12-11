-- ==============================================================================
-- MindCare — 006 Appointment Workflow (Pending/Accepted/Rejected/Cancelled/Completed),
-- Doctor-Patient RLS Policy, MSG91 Deduplication, CBT Progress & Supabase Realtime
-- Preserves all existing records without deleting data.
-- ==============================================================================

-- 1. Expand appointments status constraint safely (keep confirmed/rescheduled for existing rows)
ALTER TABLE public.appointments
  DROP CONSTRAINT IF EXISTS appointments_status_check;

ALTER TABLE public.appointments
  ADD CONSTRAINT appointments_status_check
  CHECK (status IN ('pending', 'accepted', 'rejected', 'confirmed', 'cancelled', 'completed', 'rescheduled'));

-- 2. Add columns for doctor acceptance/rejection notes & duplicate SMS prevention
ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS acceptance_sms_sent BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS doctor_response_note TEXT,
  ADD COLUMN IF NOT EXISTS responded_at TIMESTAMPTZ;

-- 3. Update unique active slot index so rejected/cancelled slots are freed for re-booking
DROP INDEX IF EXISTS public.idx_unique_active_slot_booking;
CREATE UNIQUE INDEX idx_unique_active_slot_booking
  ON public.appointments (slot_id)
  WHERE status IN ('pending', 'accepted', 'confirmed', 'rescheduled');

-- 4. Update book_appointment_atomic so new bookings start as 'pending' for doctor acceptance
CREATE OR REPLACE FUNCTION public.book_appointment_atomic(
  p_patient_id UUID,
  p_doctor_id UUID,
  p_slot_id UUID,
  p_consultation_type TEXT,
  p_reason TEXT DEFAULT NULL,
  p_patient_phone TEXT DEFAULT NULL,
  p_patient_email TEXT DEFAULT NULL,
  p_timezone TEXT DEFAULT 'Asia/Kolkata'
)
RETURNS public.appointments AS $$
DECLARE
  v_slot public.appointment_slots;
  v_doctor public.doctors;
  v_booking_code TEXT;
  v_appt public.appointments;
BEGIN
  SELECT * INTO v_doctor FROM public.doctors WHERE id = p_doctor_id;
  IF NOT FOUND OR v_doctor.verification_status <> 'verified' THEN
    RAISE EXCEPTION 'Doctor not found or not verified';
  END IF;

  SELECT * INTO v_slot
  FROM public.appointment_slots
  WHERE id = p_slot_id AND doctor_id = p_doctor_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Selected appointment slot does not exist';
  END IF;

  IF NOT v_slot.is_available THEN
    RAISE EXCEPTION 'This slot has already been booked';
  END IF;

  IF v_slot.slot_start <= NOW() THEN
    RAISE EXCEPTION 'Cannot book a slot in the past';
  END IF;

  v_booking_code := 'MC-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', '') FROM 1 FOR 8));

  INSERT INTO public.appointments (
    booking_code,
    patient_id,
    doctor_id,
    slot_id,
    consultation_type,
    status,
    reason,
    patient_phone,
    patient_email,
    timezone
  ) VALUES (
    v_booking_code,
    p_patient_id,
    p_doctor_id,
    p_slot_id,
    p_consultation_type,
    'pending',
    p_reason,
    p_patient_phone,
    p_patient_email,
    p_timezone
  )
  RETURNING * INTO v_appt;

  UPDATE public.appointment_slots
  SET is_available = FALSE
  WHERE id = p_slot_id;

  RETURN v_appt;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 5. Atomic doctor Accept / Reject RPC
CREATE OR REPLACE FUNCTION public.respond_appointment_atomic(
  p_appointment_id UUID,
  p_doctor_user_id UUID,
  p_decision TEXT,
  p_note TEXT DEFAULT NULL
)
RETURNS public.appointments AS $$
DECLARE
  v_appt public.appointments;
  v_doctor public.doctors;
BEGIN
  IF p_decision NOT IN ('accepted', 'rejected') THEN
    RAISE EXCEPTION 'Decision must be accepted or rejected';
  END IF;

  SELECT * INTO v_appt FROM public.appointments WHERE id = p_appointment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Appointment not found';
  END IF;

  SELECT * INTO v_doctor FROM public.doctors WHERE id = v_appt.doctor_id AND user_id = p_doctor_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only the assigned doctor can respond to this appointment';
  END IF;

  IF v_appt.status <> 'pending' THEN
    RAISE EXCEPTION 'Appointment has already been processed (status: %)', v_appt.status;
  END IF;

  UPDATE public.appointments
  SET
    status = p_decision,
    doctor_response_note = p_note,
    responded_at = NOW()
  WHERE id = p_appointment_id
  RETURNING * INTO v_appt;

  IF p_decision = 'rejected' THEN
    UPDATE public.appointment_slots
    SET is_available = TRUE
    WHERE id = v_appt.slot_id;
  END IF;

  RETURN v_appt;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 6. Update cancel_appointment_atomic to allow cancelling pending/accepted/confirmed/rescheduled
CREATE OR REPLACE FUNCTION public.cancel_appointment_atomic(
  p_appointment_id UUID,
  p_actor_id UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS public.appointments AS $$
DECLARE
  v_appt public.appointments;
  v_is_doctor BOOLEAN;
  v_is_admin BOOLEAN;
BEGIN
  SELECT * INTO v_appt FROM public.appointments WHERE id = p_appointment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Appointment not found';
  END IF;

  SELECT EXISTS(SELECT 1 FROM public.doctors WHERE id = v_appt.doctor_id AND user_id = p_actor_id) INTO v_is_doctor;
  SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id = p_actor_id AND role = 'admin') INTO v_is_admin;

  IF v_appt.patient_id <> p_actor_id AND NOT v_is_doctor AND NOT v_is_admin THEN
    RAISE EXCEPTION 'Not authorized to cancel this appointment';
  END IF;

  IF v_appt.status IN ('cancelled', 'completed', 'rejected') THEN
    RAISE EXCEPTION 'Appointment cannot be cancelled in its current state';
  END IF;

  UPDATE public.appointments
  SET status = 'cancelled', cancellation_reason = p_reason
  WHERE id = p_appointment_id
  RETURNING * INTO v_appt;

  UPDATE public.appointment_slots
  SET is_available = TRUE
  WHERE id = v_appt.slot_id;

  RETURN v_appt;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 7. Allow doctors to read basic profile info ONLY for patients assigned to their appointments
DROP POLICY IF EXISTS "Doctor reads assigned patient profile" ON public.profiles;
CREATE POLICY "Doctor reads assigned patient profile" ON public.profiles
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.appointments a
      WHERE a.patient_id = profiles.id
        AND a.doctor_id = public.current_doctor_id()
    )
  );

-- 8. CBT Learning Companion Progress Table (strictly private to patient)
CREATE TABLE IF NOT EXISTS public.cbt_exercises (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  module_slug TEXT NOT NULL,
  situation TEXT NOT NULL,
  emotion TEXT NOT NULL,
  automatic_thought TEXT NOT NULL,
  balanced_reframe TEXT,
  ai_explanation TEXT,
  completed BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cbt_exercises_user ON public.cbt_exercises(user_id, created_at DESC);

ALTER TABLE public.cbt_exercises ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owner manages cbt exercises" ON public.cbt_exercises;
CREATE POLICY "Owner manages cbt exercises" ON public.cbt_exercises
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP TRIGGER IF EXISTS trg_cbt_exercises_updated_at ON public.cbt_exercises;
CREATE TRIGGER trg_cbt_exercises_updated_at
  BEFORE UPDATE ON public.cbt_exercises
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 9. Enable Supabase Realtime on appointments and notifications
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.appointments;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;
