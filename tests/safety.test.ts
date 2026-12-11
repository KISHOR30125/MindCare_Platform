import { detectCrisisLanguage, HEALTHCARE_AI_SYSTEM_RULES, resolveGeminiModelCandidates } from '@/lib/ai/safety';
import { normalizeIndianPhone } from '@/lib/notifications/dispatcher';

describe('AI Healthcare Safety & Crisis Detection', () => {
  test('detects acute English crisis expressions and returns verified helplines', () => {
    const result = detectCrisisLanguage('I feel like I want to kill myself tonight');
    expect(result.isCrisis).toBe(true);
    expect(result.matchedCategory).toBe('acute_self_harm');
    expect(result.recommendedHelplines.some((h) => h.phone === '14416')).toBe(true);
    expect(result.recommendedHelplines.some((h) => h.phone === '112')).toBe(true);
    expect(result.safetyBanner).toContain('14416');
  });

  test('detects Kannada and Hindi crisis phrases', () => {
    const kn = detectCrisisLanguage('ನನಗೆ ಆತ್ಮಹತ್ಯೆ ಯೋಚನೆ ಬರುತ್ತಿದೆ');
    const hi = detectCrisisLanguage('मुझे आत्महत्या के विचार आ रहे हैं');
    expect(kn.isCrisis).toBe(true);
    expect(hi.isCrisis).toBe(true);
  });

  test('flags severe distress without misclassifying as none', () => {
    const result = detectCrisisLanguage('I feel completely alone and having a panic attack');
    expect(result.matchedCategory).toBe('severe_distress');
    expect(result.recommendedHelplines.length).toBeGreaterThan(0);
  });

  test('does not flag benign wellness questions as crisis', () => {
    const result = detectCrisisLanguage('Can you suggest a 5-minute breathing exercise for better sleep?');
    expect(result.isCrisis).toBe(false);
    expect(result.matchedCategory).toBe('none');
  });

  test('system rules prohibit medical diagnosis and voice-based diagnosis', () => {
    expect(HEALTHCARE_AI_SYSTEM_RULES).toContain('NEVER diagnose');
    expect(HEALTHCARE_AI_SYSTEM_RULES).toContain('NOT a doctor');
  });

  test('resolveGeminiModelCandidates upgrades deprecated models and defaults to gemini-3.5-flash-lite', () => {
    const fromDefault = resolveGeminiModelCandidates();
    expect(fromDefault[0]).toBe('gemini-3.5-flash-lite');

    const fromDeprecated = resolveGeminiModelCandidates('gemini-1.5-flash');
    expect(fromDeprecated[0]).toBe('gemini-3.5-flash-lite');
    expect(fromDeprecated).toContain('gemini-2.5-flash');
    expect(fromDeprecated).toContain('gemini-2.0-flash');

    const fromValid = resolveGeminiModelCandidates('gemini-2.0-flash');
    expect(fromValid[0]).toBe('gemini-2.0-flash');
    expect(fromValid).toContain('gemini-3.5-flash-lite');
  });

  test('normalizeIndianPhone formats 10-digit and +91 numbers for MSG91', () => {
    expect(normalizeIndianPhone('9876543210')).toBe('919876543210');
    expect(normalizeIndianPhone('+91 98765-43210')).toBe('919876543210');
    expect(normalizeIndianPhone('09876543210')).toBe('919876543210');
  });
});
