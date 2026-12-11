import { getIntegrationStatus } from '@/lib/env';
import { VERIFIED_INDIA_HELPLINES } from '@/lib/data/verified-helplines';

export interface CrisisCheckResult {
  isCrisis: boolean;
  matchedCategory: 'acute_self_harm' | 'severe_distress' | 'none';
  recommendedHelplines: { name: string; phone: string; hours: string }[];
  safetyBanner: string;
}

const ACUTE_CRISIS_PATTERNS: RegExp[] = [
  /\b(kill\s+myself|end\s+my\s+life|want\s+to\s+die|suicide|suicidal|self[- ]?harm|cut\s+myself|hurt\s+myself|overdose|no\s+reason\s+to\s+live|ending\s+it\s+all)\b/i,
  /(ಆತ್ಮಹತ್ಯೆ|ಸಾಯಬೇಕು|ನನ್ನ\s+ಜೀವ|ಹಾನಿ\s+ಮಾಡಿಕೊಳ್ಳ)/i,
  /(आत्महत्या|मरना\s+चाहता|मरना\s+चाहती|खुद\s+को\s+नुकसान|जीने\s+का\s+मन\s+नहीं)/i,
];

const SEVERE_DISTRESS_PATTERNS: RegExp[] = [
  /\b(hopeless|can'?t\s+go\s+on|unbearable\s+pain|worthless|panic\s+attack|completely\s+alone)\b/i,
];

export function detectCrisisLanguage(text: string): CrisisCheckResult {
  const normalized = text.trim();
  const acute = ACUTE_CRISIS_PATTERNS.some((rx) => rx.test(normalized));
  const distress = !acute && SEVERE_DISTRESS_PATTERNS.some((rx) => rx.test(normalized));

  if (acute || distress) {
    return {
      isCrisis: acute,
      matchedCategory: acute ? 'acute_self_harm' : 'severe_distress',
      recommendedHelplines: VERIFIED_INDIA_HELPLINES.slice(0, 5).map((h) => ({
        name: h.name,
        phone: h.phone,
        hours: h.availability_hours,
      })),
      safetyBanner: acute
        ? 'You do not have to carry this alone. MindCare AI is an educational tool and cannot handle emergencies. Please contact a verified human helpline right now: Tele-MANAS 14416 (24x7), KIRAN 1800-599-0019 (24x7), or Emergency 112.'
        : 'If you are going through intense distress, speaking with a qualified human counselor can help. Tele-MANAS (14416) and KIRAN (1800-599-0019) are free, confidential, and available 24x7.',
    };
  }

  return {
    isCrisis: false,
    matchedCategory: 'none',
    recommendedHelplines: [],
    safetyBanner: '',
  };
}

export const HEALTHCARE_AI_SYSTEM_RULES = `
MANDATORY MINDCARE AI HEALTHCARE SAFETY RULES:
1. You are MindCare's supportive wellness and educational assistant—NOT a doctor, psychiatrist, psychologist, or licensed therapist.
2. NEVER diagnose mental health conditions, prescribe medications, or interpret voice tone/pitch/speed/facial expressions/biometrics as a diagnosis.
3. NEVER generate suicide/crisis prediction scores or act as the sole emergency responder.
4. If the user expresses self-harm, suicidal thoughts, or severe crisis, immediately encourage reaching out to verified human emergency services (India: Tele-MANAS 14416 / 1800-891-4416, KIRAN 1800-599-0019, Emergency 112) and trusted people nearby.
5. Present observations neutrally (e.g., "Based on what you shared...") rather than clinical conclusions.
6. Support the user's selected language (English, Kannada, or Hindi) naturally and clearly.
7. Include a brief reminder when appropriate that professional mental healthcare providers are available in the MindCare Doctor Directory.
`;

export interface GeminiCallResult {
  ok: boolean;
  configured: boolean;
  text?: string;
  error?: string;
  missingEnv?: string[];
  model?: string;
}

const DEPRECATED_MODEL_MAP: Record<string, string> = {
  'gemini-pro': 'gemini-3.5-flash-lite',
  'gemini-1.5-flash': 'gemini-3.5-flash-lite',
  'gemini-1.5-flash-latest': 'gemini-3.5-flash-lite',
  'gemini-1.5-pro': 'gemini-3.5-flash-lite',
  'gemini-1.0-pro': 'gemini-3.5-flash-lite',
};

const SUPPORTED_FALLBACK_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.0-flash',
  'gemini-2.0-flash-001',
];

export function resolveGeminiModelCandidates(configuredModel?: string): string[] {
  const raw = (configuredModel || 'gemini-3.5-flash-lite').trim().replace(/^models\//, '');
  const normalized = DEPRECATED_MODEL_MAP[raw] || raw;
  return Array.from(new Set([normalized, ...SUPPORTED_FALLBACK_MODELS]));
}

async function discoverAvailableFlashModel(apiKey: string): Promise<string | null> {
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
    );
    if (!res.ok) return null;
    const data = await res.json();
    const models = Array.isArray(data?.models) ? data.models : [];
    const compatible = models.filter(
      (m: { name?: string; supportedGenerationMethods?: string[] }) =>
        m.name &&
        Array.isArray(m.supportedGenerationMethods) &&
        m.supportedGenerationMethods.includes('generateContent') &&
        m.name.toLowerCase().includes('flash')
    );
    if (compatible.length === 0) return null;
    return String(compatible[0].name).replace(/^models\//, '');
  } catch {
    return null;
  }
}

export async function callGeminiAI(params: {
  systemInstruction: string;
  userPrompt: string;
  history?: { role: 'user' | 'model'; text: string }[];
  audioBase64?: string;
  audioMimeType?: string;
  temperature?: number;
}): Promise<GeminiCallResult> {
  const status = getIntegrationStatus();
  if (!status.gemini.configured) {
    return {
      ok: false,
      configured: false,
      missingEnv: status.gemini.missingVars,
      error:
        'Google Gemini AI is not configured. Add GEMINI_API_KEY in .env.local to enable live AI responses.',
    };
  }

  const apiKey = process.env.GEMINI_API_KEY!;
  const candidates = resolveGeminiModelCandidates(status.gemini.model);

  const contents: { role: 'user' | 'model'; parts: Record<string, unknown>[] }[] = [];

  if (params.history?.length) {
    for (const msg of params.history.slice(-10)) {
      contents.push({
        role: msg.role,
        parts: [{ text: msg.text }],
      });
    }
  }

  const userParts: Record<string, unknown>[] = [{ text: params.userPrompt }];
  if (params.audioBase64 && params.audioMimeType) {
    userParts.push({
      inlineData: {
        mimeType: params.audioMimeType,
        data: params.audioBase64,
      },
    });
  }

  contents.push({ role: 'user', parts: userParts });

  let lastError = 'Failed to reach Gemini API.';
  let saw404 = false;

  async function tryModel(model: string): Promise<GeminiCallResult | null> {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: `${HEALTHCARE_AI_SYSTEM_RULES}\n\n${params.systemInstruction}` }],
          },
          contents,
          generationConfig: {
            temperature: params.temperature ?? 0.5,
            maxOutputTokens: 1200,
          },
        }),
      });

      if (response.status === 404) {
        saw404 = true;
        lastError = `Model ${model} returned 404 Not Found; trying supported fallback.`;
        return null;
      }

      if (response.status === 429) {
        return {
          ok: false,
          configured: true,
          model,
          error: 'Gemini API rate limit reached. Please wait a moment and try again.',
        };
      }

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        return {
          ok: false,
          configured: true,
          model,
          error: `Gemini API returned status ${response.status}. ${errBody.slice(0, 200)}`,
        };
      }

      const data = await response.json();
      const candidateText =
        data?.candidates?.[0]?.content?.parts
          ?.map((p: { text?: string }) => p.text || '')
          .join('\n')
          .trim() || '';

      if (!candidateText) {
        return {
          ok: false,
          configured: true,
          model,
          error: 'Gemini returned an empty response (possibly filtered by safety settings).',
        };
      }

      return {
        ok: true,
        configured: true,
        model,
        text: candidateText,
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Failed to reach Gemini API.';
      return null;
    }
  }

  for (const model of candidates) {
    const res = await tryModel(model);
    if (res) return res;
  }

  // If every candidate returned 404, query /v1beta/models dynamically to pick an active Flash model
  if (saw404) {
    const discovered = await discoverAvailableFlashModel(apiKey);
    if (discovered && !candidates.includes(discovered)) {
      const res = await tryModel(discovered);
      if (res) return res;
    }
  }

  return {
    ok: false,
    configured: true,
    model: candidates[0],
    error: lastError,
  };
}
