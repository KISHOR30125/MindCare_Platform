import { NextResponse } from 'next/server';
import { getSupabaseAnonServerClient, getSupabaseServiceClient } from '@/lib/supabase/clients';
import { getAppBaseUrl, getIntegrationStatus } from '@/lib/env';
import { getDashboardPathForRole, resolveUserRole, setAuthCookies } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const tokenHash = url.searchParams.get('token_hash');
  const type = url.searchParams.get('type');
  const requestedNext = url.searchParams.get('next');
  const baseUrl = getAppBaseUrl(req);

  if (!getIntegrationStatus().supabase.configured) {
    return NextResponse.redirect(`${baseUrl}/auth/login?error=supabase_not_configured`);
  }

  const supabase = getSupabaseAnonServerClient();
  if (!supabase) {
    return NextResponse.redirect(`${baseUrl}/auth/login?error=supabase_not_configured`);
  }

  let session: { access_token: string; refresh_token: string } | null = null;
  let authUser: { id: string; user_metadata?: Record<string, unknown> } | null = null;

  if (code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error && data.session && data.user) {
      session = data.session;
      authUser = data.user;
    }
  } else if (tokenHash && type) {
    const { data, error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: type as 'recovery' | 'signup' | 'email',
    });
    if (!error && data.session && data.user) {
      session = data.session;
      authUser = data.user;
    }
  }

  if (session && authUser) {
    let targetPath = requestedNext && requestedNext.startsWith('/') ? requestedNext : '';
    if (!targetPath) {
      if (type === 'recovery') {
        targetPath = '/auth/reset-password';
      } else {
        const reader =
          getSupabaseServiceClient() ||
          getSupabaseAnonServerClient(session.access_token) ||
          supabase;
        const { role } = await resolveUserRole(
          reader,
          authUser.id,
          authUser.user_metadata?.role
        );
        targetPath = getDashboardPathForRole(role);
      }
    }
    const res = NextResponse.redirect(`${baseUrl}${targetPath}`);
    setAuthCookies(res, session.access_token, session.refresh_token);
    return res;
  }

  return NextResponse.redirect(`${baseUrl}/auth/login?error=invalid_or_expired_link`);
}
