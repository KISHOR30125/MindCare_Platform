-- ==============================================================================
-- MindCare — 007 Chatbot Conversations/Messages, Medical Records & Ramaiah Hospital
-- Ensures all 10 required tables exist with strict RLS & verified hospital seed.
-- ==============================================================================

-- 1. chatbot_conversations
CREATE TABLE IF NOT EXISTS public.chatbot_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'New Wellness Conversation',
  language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'kn', 'hi')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chatbot_conversations_user
  ON public.chatbot_conversations(user_id, updated_at DESC);

ALTER TABLE public.chatbot_conversations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owner manages chatbot conversations" ON public.chatbot_conversations;
CREATE POLICY "Owner manages chatbot conversations" ON public.chatbot_conversations
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP TRIGGER IF EXISTS trg_chatbot_conversations_updated_at ON public.chatbot_conversations;
CREATE TRIGGER trg_chatbot_conversations_updated_at
  BEFORE UPDATE ON public.chatbot_conversations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 2. chatbot_messages
CREATE TABLE IF NOT EXISTS public.chatbot_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.chatbot_conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content TEXT NOT NULL,
  model_used TEXT,
  safety_flagged BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chatbot_messages_conv
  ON public.chatbot_messages(conversation_id, created_at ASC);

ALTER TABLE public.chatbot_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owner manages chatbot messages" ON public.chatbot_messages;
CREATE POLICY "Owner manages chatbot messages" ON public.chatbot_messages
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP TRIGGER IF EXISTS trg_chatbot_messages_updated_at ON public.chatbot_messages;
CREATE TRIGGER trg_chatbot_messages_updated_at
  BEFORE UPDATE ON public.chatbot_messages
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3. medical_records
CREATE TABLE IF NOT EXISTS public.medical_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  doctor_id UUID REFERENCES public.doctors(id) ON DELETE SET NULL,
  appointment_id UUID REFERENCES public.appointments(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  record_type TEXT NOT NULL DEFAULT 'summary' CHECK (record_type IN ('summary', 'prescription', 'lab_report', 'assessment', 'other')),
  summary TEXT NOT NULL,
  file_url TEXT,
  shared_with_doctor BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_medical_records_patient
  ON public.medical_records(patient_id, created_at DESC);

ALTER TABLE public.medical_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Patient manages own medical records" ON public.medical_records;
CREATE POLICY "Patient manages own medical records" ON public.medical_records
  FOR ALL USING (auth.uid() = patient_id) WITH CHECK (auth.uid() = patient_id);

DROP POLICY IF EXISTS "Authorized doctor reads shared medical records" ON public.medical_records;
CREATE POLICY "Authorized doctor reads shared medical records" ON public.medical_records
  FOR SELECT USING (
    shared_with_doctor = TRUE
    AND (
      doctor_id = public.current_doctor_id()
      OR EXISTS (
        SELECT 1 FROM public.appointments a
        WHERE a.patient_id = medical_records.patient_id
          AND a.doctor_id = public.current_doctor_id()
          AND a.status IN ('pending', 'accepted', 'confirmed', 'completed')
      )
    )
  );

DROP TRIGGER IF EXISTS trg_medical_records_updated_at ON public.medical_records;
CREATE TRIGGER trg_medical_records_updated_at
  BEFORE UPDATE ON public.medical_records
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. Verified Ramaiah Memorial Hospital (Bengaluru, Karnataka) seed
INSERT INTO public.hospitals (
  name,
  type,
  address,
  city,
  state,
  country,
  phone,
  emergency_available,
  latitude,
  longitude,
  website,
  services,
  is_verified,
  is_sample
)
SELECT
  'Ramaiah Memorial Hospital',
  'hospital',
  'New BEL Road, M. S. Ramaiah Nagar, MSRIT Post, Bengaluru, Karnataka 560054',
  'Bengaluru',
  'Karnataka',
  'India',
  '+91 80 6215 3300',
  TRUE,
  13.039709,
  77.557435,
  'https://msrmh.com',
  ARRAY['Emergency Care (1800 123 1133)', 'Psychiatry', 'Multi-Specialty Care', 'Counseling'],
  TRUE,
  FALSE
WHERE NOT EXISTS (
  SELECT 1 FROM public.hospitals WHERE name ILIKE '%Ramaiah Memorial Hospital%'
);
