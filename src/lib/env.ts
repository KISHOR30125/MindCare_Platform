export interface IntegrationStatus {
  supabase: {
    configured: boolean;
    hasServiceRole: boolean;
    missingVars: string[];
  };
  gemini: {
    configured: boolean;
    model: string;
    missingVars: string[];
  };
  sms: {
    configured: boolean;
    provider: 'twilio' | 'msg91' | 'none';
    missingVars: string[];
  };
  email: {
    configured: boolean;
    provider: 'resend' | 'none';
    missingVars: string[];
  };
  maps: {
    provider: 'osm' | 'google';
    googleConfigured: boolean;
    googleBrowserConfigured: boolean;
  };
}

function isRealValue(val: string | undefined): boolean {
  if (!val) return false;
  const trimmed = val.trim();
  if (!trimmed) return false;
  if (
    trimmed.includes('your-project-ref') ||
    trimmed.includes('your-supabase-') ||
    trimmed.includes('your-google-gemini') ||
    trimmed.includes('replace-with-')
  ) {
    return false;
  }
  return true;
}

export function getIntegrationStatus(): IntegrationStatus {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const supabaseService = process.env.SUPABASE_SERVICE_ROLE_KEY;

  const missingSupabase: string[] = [];
  if (!isRealValue(supabaseUrl)) missingSupabase.push('NEXT_PUBLIC_SUPABASE_URL');
  if (!isRealValue(supabaseAnon)) missingSupabase.push('NEXT_PUBLIC_SUPABASE_ANON_KEY');

  const geminiKey = process.env.GEMINI_API_KEY;
  const missingGemini: string[] = isRealValue(geminiKey) ? [] : ['GEMINI_API_KEY'];

  const smsProvider = (process.env.SMS_PROVIDER || 'twilio').toLowerCase();
  let smsConfigured = false;
  const missingSms: string[] = [];
  if (smsProvider === 'msg91') {
    if (!isRealValue(process.env.MSG91_AUTH_KEY)) missingSms.push('MSG91_AUTH_KEY');
    if (!isRealValue(process.env.MSG91_TEMPLATE_ID)) missingSms.push('MSG91_TEMPLATE_ID');
    smsConfigured = missingSms.length === 0;
  } else {
    if (!isRealValue(process.env.TWILIO_ACCOUNT_SID)) missingSms.push('TWILIO_ACCOUNT_SID');
    if (!isRealValue(process.env.TWILIO_AUTH_TOKEN)) missingSms.push('TWILIO_AUTH_TOKEN');
    if (!isRealValue(process.env.TWILIO_FROM_NUMBER)) missingSms.push('TWILIO_FROM_NUMBER');
    smsConfigured = missingSms.length === 0;
  }

  const resendKey = process.env.RESEND_API_KEY;
  const emailConfigured = isRealValue(resendKey);
  const missingEmail = emailConfigured ? [] : ['RESEND_API_KEY'];

  const googleMapsConfigured = isRealValue(process.env.GOOGLE_MAPS_API_KEY);
  const googleMapsBrowserKey = isRealValue(process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY);

  return {
    supabase: {
      configured: missingSupabase.length === 0,
      hasServiceRole: isRealValue(supabaseService),
      missingVars: missingSupabase,
    },
    gemini: {
      configured: missingGemini.length === 0,
      model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
      missingVars: missingGemini,
    },
    sms: {
      configured: smsConfigured,
      provider: smsConfigured ? (smsProvider === 'msg91' ? 'msg91' : 'twilio') : 'none',
      missingVars: missingSms,
    },
    email: {
      configured: emailConfigured,
      provider: emailConfigured ? 'resend' : 'none',
      missingVars: missingEmail,
    },
    maps: {
      provider:
        (googleMapsConfigured || googleMapsBrowserKey) &&
        process.env.NEXT_PUBLIC_MAP_PROVIDER !== 'osm'
          ? 'google'
          : 'osm',
      googleConfigured: googleMapsConfigured,
      googleBrowserConfigured: googleMapsBrowserKey,
    },
  };
}

export function getAppBaseUrl(req?: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL;
  if (configured && !configured.includes('localhost:3000')) {
    return configured.replace(/\/$/, '');
  }
  const vercelProd = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
  if (vercelProd) {
    const withProto = vercelProd.startsWith('http') ? vercelProd : `https://${vercelProd}`;
    return withProto.replace(/\/$/, '');
  }
  const netlifyUrl = process.env.DEPLOY_PRIME_URL || process.env.URL;
  if (netlifyUrl) {
    return netlifyUrl.replace(/\/$/, '');
  }
  if (req) {
    const proto = req.headers.get('x-forwarded-proto') || 'http';
    const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
    if (host) return `${proto}://${host}`;
  }
  return (configured || 'http://localhost:3000').replace(/\/$/, '');
}
