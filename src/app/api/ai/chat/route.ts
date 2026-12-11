import { NextResponse } from 'next/server';
import { z } from 'zod';
import { callGeminiAI, detectCrisisLanguage } from '@/lib/ai/safety';
import { getSessionUser, supabaseNotConfiguredResponse } from '@/lib/auth/session';
import { getSupabaseAnonServerClient, getSupabaseServiceClient } from '@/lib/supabase/clients';
import { getIntegrationStatus } from '@/lib/env';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';
import { isValidUuid, sanitizeText } from '@/lib/security/sanitize';

export const dynamic = 'force-dynamic';

const aiRequestSchema = z.object({
  module: z
    .enum([
      'chatbot',
      'voice_assessment',
      'wellness_twin',
      'knowledge',
      'cbt',
      'consultation_prep',
      'planner',
      'doctor_match',
    ])
    .default('chatbot'),
  language: z.enum(['en', 'kn', 'hi']).default('en'),
  message: z.string().min(1).max(4000),
  conversationId: z.string().uuid().optional(),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'model']),
        text: z.string().max(4000),
      })
    )
    .optional(),
  audioBase64: z.string().max(6_000_000).optional(),
  audioMimeType: z.string().max(80).optional(),
  contextData: z.record(z.unknown()).optional(),
  saveToHistory: z.boolean().optional(),
});

const MODULE_PROMPTS: Record<string, string> = {
  chatbot:
    'Act as a calm, empathetic mental wellness guide. Suggest grounding, breathing, mindfulness, sleep hygiene, or journaling prompts when helpful. Remind the user you are not a doctor or therapist.',
  voice_assessment:
    'The user submitted a voice-transcribed self-reflection along with self-reported mood, stress, and sleep scores. Provide an encouraging, non-diagnostic wellness summary and 3 practical educational suggestions. NEVER diagnose from voice, pitch, accent, speed, or tone.',
  wellness_twin:
    'Act as the user’s Personal AI Wellness Twin—an educational pattern-reflection companion. Summarize self-reported mood, sleep, and goal patterns neutrally. Explicitly state this is not a medical digital replica or diagnostic system.',
  knowledge:
    'Act as a Mental Health Knowledge Assistant. Explain concepts clearly using established public-health knowledge (WHO, NIMHANS, Tele-MANAS) and explain when speaking to a qualified professional may help.',
  cbt:
    'Act as an educational CBT Learning Companion. Guide the user gently through identifying an automatic thought, examining balanced evidence, and crafting a realistic reframe. Clearly state this is a learning tool, not professional therapy.',
  consultation_prep:
    'Help the patient prepare for an upcoming doctor consultation by organizing: (1) Concise summary of user-entered concerns, (2) 4–6 thoughtful questions to ask the doctor, (3) Suggested topics & preparation checklist. Remind the patient to review before sharing.',
  planner:
    'Generate a customizable, gentle daily wellness schedule (morning check-in, mindfulness, breaks, light movement, journaling, sleep wind-down) tailored to the user’s request.',
  doctor_match:
    'Based on the user’s preferences (specialty, location, language, consultation type), explain transparently why each matching criteria matters and remind them that final clinical suitability is determined with a verified professional.',
};

const LANG_NAMES: Record<'en' | 'kn' | 'hi', string> = {
  en: 'English',
  kn: 'Kannada (ಕನ್ನಡ)',
  hi: 'Hindi (हिन्दी)',
};

export async function GET(req: Request) {
  if (!getIntegrationStatus().supabase.configured) {
    return NextResponse.json({ configured: false, conversations: [], messages: [] });
  }
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const client = getSupabaseServiceClient() || getSupabaseAnonServerClient(user.accessToken);
  if (!client) return supabaseNotConfiguredResponse();

  const { searchParams } = new URL(req.url);
  const conversationId = searchParams.get('conversationId');

  const { data: conversations } = await client
    .from('chatbot_conversations')
    .select('id, title, language, updated_at, created_at')
    .eq('user_id', user.id)
    .order('updated_at', { ascending: false })
    .limit(20);

  let messages: { id: string; role: string; content: string; created_at: string }[] = [];
  if (conversationId && isValidUuid(conversationId)) {
    const { data: msgs } = await client
      .from('chatbot_messages')
      .select('id, role, content, model_used, created_at')
      .eq('conversation_id', conversationId)
      .eq('user_id', user.id)
      .order('created_at', { ascending: true });
    messages = msgs || [];
  }

  return NextResponse.json({
    configured: true,
    conversations: conversations || [],
    messages,
  });
}

export async function POST(req: Request) {
  const ip = getClientIp(req);
  const rl = checkRateLimit(`ai:${ip}`, 25, 60_000);
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Too many AI requests. Please wait a moment.' }, { status: 429 });
  }

  const body = await req.json().catch(() => null);
  const parsed = aiRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid AI request', details: parsed.error.flatten() }, { status: 400 });
  }

  const user = await getSessionUser();
  const {
    module,
    language,
    message,
    conversationId: requestedConvId,
    history,
    audioBase64,
    audioMimeType,
    contextData,
    saveToHistory,
  } = parsed.data;

  // Deterministic Crisis Detection & Safe Routing
  const crisisCheck = detectCrisisLanguage(message);

  // Load persisted history from chatbot_messages if user passed conversationId
  let resolvedHistory = history;
  const dbClient =
    user && getIntegrationStatus().supabase.configured
      ? getSupabaseServiceClient() || getSupabaseAnonServerClient(user.accessToken)
      : null;

  if ((!resolvedHistory || resolvedHistory.length === 0) && requestedConvId && dbClient && user) {
    const { data: prevMsgs } = await dbClient
      .from('chatbot_messages')
      .select('role, content')
      .eq('conversation_id', requestedConvId)
      .eq('user_id', user.id)
      .order('created_at', { ascending: true })
      .limit(12);
    if (prevMsgs?.length) {
      resolvedHistory = prevMsgs.map((m) => ({
        role: m.role === 'user' ? ('user' as const) : ('model' as const),
        text: m.content,
      }));
    }
  }

  const systemInstruction = `${MODULE_PROMPTS[module]}\nRespond in ${LANG_NAMES[language as 'en' | 'kn' | 'hi']}.`;
  const fullPrompt = contextData
    ? `${message}\n\nUser-provided self-reported context:\n${JSON.stringify(contextData)}`
    : message;

  const aiResult = await callGeminiAI({
    systemInstruction,
    userPrompt: fullPrompt,
    history: resolvedHistory,
    audioBase64,
    audioMimeType,
  });

  if (!aiResult.configured) {
    return NextResponse.json(
      {
        configured: false,
        crisisCheck,
        error: aiResult.error,
        missingEnv: aiResult.missingEnv,
        setupInstructions:
          'Set GEMINI_API_KEY in your .env.local or Vercel Environment Variables to activate live Google Gemini AI responses.',
      },
      { status: 503 }
    );
  }

  if (!aiResult.ok || !aiResult.text) {
    return NextResponse.json(
      {
        configured: true,
        crisisCheck,
        error: aiResult.error || 'AI provider failed to respond.',
      },
      { status: 502 }
    );
  }

  let activeConversationId: string | null = requestedConvId || null;

  if (user && saveToHistory !== false && dbClient) {
    if (module === 'voice_assessment' && contextData) {
      await dbClient.from('wellness_assessments').insert({
        user_id: user.id,
        language,
        transcript: sanitizeText(message, 4000),
        mood_score: typeof contextData.moodScore === 'number' ? contextData.moodScore : null,
        stress_score: typeof contextData.stressScore === 'number' ? contextData.stressScore : null,
        sleep_hours: typeof contextData.sleepHours === 'number' ? contextData.sleepHours : null,
        ai_summary: aiResult.text,
        consented_to_save: true,
      });
    } else if (module === 'chatbot') {
      // Persist into chatbot_conversations & chatbot_messages
      if (!activeConversationId) {
        const { data: conv } = await dbClient
          .from('chatbot_conversations')
          .insert({
            user_id: user.id,
            title: sanitizeText(message.slice(0, 60), 60),
            language,
          })
          .select('id')
          .single();
        activeConversationId = conv?.id || null;
      }

      if (activeConversationId) {
        await dbClient.from('chatbot_messages').insert([
          {
            conversation_id: activeConversationId,
            user_id: user.id,
            role: 'user',
            content: sanitizeText(message, 4000),
            safety_flagged: crisisCheck.isCrisis,
          },
          {
            conversation_id: activeConversationId,
            user_id: user.id,
            role: 'assistant',
            content: aiResult.text,
            model_used: aiResult.model || null,
            safety_flagged: crisisCheck.isCrisis,
          },
        ]);
      }
    } else {
      const { data: conv } = await dbClient
        .from('ai_conversations')
        .insert({
          user_id: user.id,
          module: ['knowledge', 'cbt', 'twin', 'consultation_prep'].includes(
            module === 'wellness_twin' ? 'twin' : module
          )
            ? module === 'wellness_twin'
              ? 'twin'
              : module
            : 'chatbot',
          title: sanitizeText(message.slice(0, 60), 60),
          language,
        })
        .select('id')
        .single();

      if (conv) {
        await dbClient.from('ai_messages').insert([
          {
            conversation_id: conv.id,
            user_id: user.id,
            role: 'user',
            content: sanitizeText(message, 4000),
            safety_flagged: crisisCheck.isCrisis,
          },
          {
            conversation_id: conv.id,
            user_id: user.id,
            role: 'assistant',
            content: aiResult.text,
            safety_flagged: crisisCheck.isCrisis,
          },
        ]);
      }
    }
  }

  return NextResponse.json({
    configured: true,
    model: aiResult.model,
    conversationId: activeConversationId,
    reply: aiResult.text,
    crisisCheck,
    disclaimer:
      'Educational wellness support only—not a medical diagnosis, therapy, or emergency service.',
  });
}
