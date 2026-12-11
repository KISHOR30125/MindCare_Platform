import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseAnonServerClient, getSupabaseServiceClient } from '@/lib/supabase/clients';
import { getIntegrationStatus } from '@/lib/env';

export type UserRole = 'patient' | 'doctor' | 'admin';

export interface SessionUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  preferredLanguage: 'en' | 'kn' | 'hi';
  phone?: string | null;
  city?: string | null;
  state?: string | null;
  accessToken: string;
  refreshedTokens?: {
    accessToken: string;
    refreshToken: string;
  };
}

export const ACCESS_TOKEN_COOKIE = 'mc_access_token';
export const REFRESH_TOKEN_COOKIE = 'mc_refresh_token';

export function getDashboardPathForRole(role: UserRole): string {
  if (role === 'admin') return '/dashboard/admin';
  if (role === 'doctor') return '/dashboard/doctor';
  return '/dashboard/patient';
}

export async function resolveUserRole(
  client: SupabaseClient,
  userId: string,
  metadataRole?: unknown
): Promise<{
  role: UserRole;
  profile: {
    id: string;
    email: string;
    full_name: string;
    role: string;
    preferred_language: string;
    phone: string | null;
    city: string | null;
    state: string | null;
    is_active: boolean;
  } | null;
}> {
  const { data: profile } = await client
    .from('profiles')
    .select('id, email, full_name, role, preferred_language, phone, city, state, is_active')
    .eq('id', userId)
    .maybeSingle();

  if (profile?.role && ['patient', 'doctor', 'admin'].includes(profile.role)) {
    // Double check if profile says patient while an existing doctor row belongs to this user
    if (profile.role === 'patient') {
      const { data: docRow } = await client
        .from('doctors')
        .select('id')
        .eq('user_id', userId)
        .maybeSingle();
      if (docRow) {
        return { role: 'doctor', profile: { ...profile, role: 'doctor' } };
      }
    }
    return { role: profile.role as UserRole, profile };
  }

  // Fallback check: doctors table, then signup metadata (never allows self-promoting to admin)
  const { data: docRow } = await client
    .from('doctors')
    .select('id')
    .eq('user_id', userId)
    .maybeSingle();

  if (docRow) {
    return { role: 'doctor', profile };
  }

  if (metadataRole === 'doctor') {
    return { role: 'doctor', profile };
  }

  return { role: 'patient', profile };
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const status = getIntegrationStatus();
  if (!status.supabase.configured) return null;

  const cookieStore = cookies();
  let accessToken = cookieStore.get(ACCESS_TOKEN_COOKIE)?.value;
  const refreshToken = cookieStore.get(REFRESH_TOKEN_COOKIE)?.value;

  if (!accessToken && !refreshToken) return null;

  let refreshedTokens: SessionUser['refreshedTokens'];
  let supabase = accessToken ? getSupabaseAnonServerClient(accessToken) : null;
  let userResult = supabase && accessToken ? await supabase.auth.getUser(accessToken) : null;

  if ((!userResult || userResult.error || !userResult.data.user) && refreshToken) {
    const anon = getSupabaseAnonServerClient();
    if (anon) {
      const { data: refreshData, error: refreshErr } = await anon.auth.refreshSession({
        refresh_token: refreshToken,
      });
      if (!refreshErr && refreshData.session?.access_token && refreshData.user) {
        accessToken = refreshData.session.access_token;
        refreshedTokens = {
          accessToken: refreshData.session.access_token,
          refreshToken: refreshData.session.refresh_token || refreshToken,
        };
        supabase = getSupabaseAnonServerClient(accessToken);
        userResult = { data: { user: refreshData.user }, error: null } as typeof userResult;
      }
    }
  }

  if (!userResult || userResult.error || !userResult.data.user || !accessToken || !supabase) {
    return null;
  }

  const authUser = userResult.data.user;
  const reader = getSupabaseServiceClient() || supabase;
  const { role, profile } = await resolveUserRole(
    reader,
    authUser.id,
    authUser.user_metadata?.role
  );

  if (profile && profile.is_active === false) return null;

  return {
    id: authUser.id,
    email: profile?.email || authUser.email || '',
    fullName:
      profile?.full_name || (authUser.user_metadata?.full_name as string) || 'MindCare User',
    role,
    preferredLanguage: (profile?.preferred_language as 'en' | 'kn' | 'hi') || 'en',
    phone: profile?.phone || null,
    city: profile?.city || null,
    state: profile?.state || null,
    accessToken,
    refreshedTokens,
  };
}

export function setAuthCookies(res: NextResponse, accessToken: string, refreshToken?: string) {
  const isProd = process.env.NODE_ENV === 'production';
  res.cookies.set(ACCESS_TOKEN_COOKIE, accessToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd,
    path: '/',
    maxAge: 60 * 60 * 24 * 7,
  });
  if (refreshToken) {
    res.cookies.set(REFRESH_TOKEN_COOKIE, refreshToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProd,
      path: '/',
      maxAge: 60 * 60 * 24 * 30,
    });
  }
}

export function clearAuthCookies(res: NextResponse) {
  res.cookies.set(ACCESS_TOKEN_COOKIE, '', { httpOnly: true, path: '/', maxAge: 0 });
  res.cookies.set(REFRESH_TOKEN_COOKIE, '', { httpOnly: true, path: '/', maxAge: 0 });
}

export function supabaseNotConfiguredResponse() {
  const status = getIntegrationStatus();
  return NextResponse.json(
    {
      error: 'Database & authentication service is not configured.',
      configured: false,
      missingEnv: status.supabase.missingVars,
      setupInstructions:
        'Configure NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in .env.local and run the SQL migrations in supabase/migrations/.',
    },
    { status: 503 }
  );
}

export async function recordAuditLog(params: {
  actorId?: string | null;
  actorRole?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
}) {
  try {
    const admin = getSupabaseServiceClient();
    if (!admin) return;
    await admin.from('audit_logs').insert({
      actor_id: params.actorId || null,
      actor_role: params.actorRole || null,
      action: params.action,
      resource_type: params.resourceType,
      resource_id: params.resourceId || null,
      metadata: params.metadata || {},
      ip_address: params.ipAddress || null,
    });
  } catch {
    // Non-blocking audit logger
  }
}
