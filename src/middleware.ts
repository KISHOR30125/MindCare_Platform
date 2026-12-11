import { NextRequest, NextResponse } from 'next/server';

const ACCESS_COOKIE = 'mc_access_token';
const REFRESH_COOKIE = 'mc_refresh_token';

const PATIENT_ONLY_PREFIXES = [
  '/dashboard/patient',
  '/appointments/book',
  '/wellness/mood',
  '/wellness/journal',
  '/wellness/planner',
  '/ai-wellness/wellness-twin',
  '/ai-wellness/cbt',
];

const DOCTOR_ONLY_PREFIXES = ['/dashboard/doctor'];
const ADMIN_ONLY_PREFIXES = ['/dashboard/admin'];
const AUTH_REQUIRED_PREFIXES = [
  '/dashboard/patient',
  '/dashboard/doctor',
  '/dashboard/admin',
  '/profile',
  '/notifications',
  '/settings/privacy',
];

function matchesPrefix(pathname: string, prefixes: string[]): boolean {
  return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function redirectToRoleHome(req: NextRequest, role: string): NextResponse {
  const target =
    role === 'admin'
      ? '/dashboard/admin'
      : role === 'doctor'
      ? '/dashboard/doctor'
      : '/dashboard/patient';
  return NextResponse.redirect(new URL(target, req.url));
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnon || supabaseUrl.includes('your-project-ref')) {
    return NextResponse.next();
  }

  let accessToken = req.cookies.get(ACCESS_COOKIE)?.value;
  const refreshToken = req.cookies.get(REFRESH_COOKIE)?.value;

  if (!accessToken && !refreshToken) {
    if (matchesPrefix(pathname, AUTH_REQUIRED_PREFIXES)) {
      const loginUrl = new URL('/auth/login', req.url);
      loginUrl.searchParams.set('next', pathname);
      return NextResponse.redirect(loginUrl);
    }
    return NextResponse.next();
  }

  let authUser: { id: string; user_metadata?: { role?: string } } | null = null;
  let newAccessToken: string | null = null;
  let newRefreshToken: string | null = null;

  if (accessToken) {
    const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: {
        apikey: supabaseAnon,
        Authorization: `Bearer ${accessToken}`,
      },
    }).catch(() => null);
    if (userRes?.ok) {
      authUser = await userRes.json().catch(() => null);
    }
  }

  // Refresh session automatically in middleware if access token expired
  if (!authUser && refreshToken) {
    const refreshRes = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: {
        apikey: supabaseAnon,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ refresh_token: refreshToken }),
    }).catch(() => null);

    if (refreshRes?.ok) {
      const refreshed = await refreshRes.json().catch(() => null);
      if (refreshed?.access_token && refreshed?.user?.id) {
        accessToken = refreshed.access_token;
        newAccessToken = refreshed.access_token;
        newRefreshToken = refreshed.refresh_token || refreshToken;
        authUser = refreshed.user;
      }
    }
  }

  if (!authUser || !accessToken) {
    if (matchesPrefix(pathname, AUTH_REQUIRED_PREFIXES)) {
      const loginUrl = new URL('/auth/login', req.url);
      loginUrl.searchParams.set('next', pathname);
      return NextResponse.redirect(loginUrl);
    }
    return NextResponse.next();
  }

  // Resolve real role from profiles (and doctors fallback) via user JWT under RLS
  let role = authUser.user_metadata?.role === 'doctor' ? 'doctor' : 'patient';

  const profRes = await fetch(
    `${supabaseUrl}/rest/v1/profiles?select=role&id=eq.${encodeURIComponent(authUser.id)}&limit=1`,
    {
      headers: {
        apikey: supabaseAnon,
        Authorization: `Bearer ${accessToken}`,
      },
    }
  ).catch(() => null);

  if (profRes?.ok) {
    const rows = await profRes.json().catch(() => []);
    if (Array.isArray(rows) && rows[0]?.role) {
      role = rows[0].role;
    }
  }

  if (role === 'patient') {
    const docRes = await fetch(
      `${supabaseUrl}/rest/v1/doctors?select=id&user_id=eq.${encodeURIComponent(authUser.id)}&limit=1`,
      {
        headers: {
          apikey: supabaseAnon,
          Authorization: `Bearer ${accessToken}`,
        },
      }
    ).catch(() => null);
    if (docRes?.ok) {
      const docRows = await docRes.json().catch(() => []);
      if (Array.isArray(docRows) && docRows.length > 0) {
        role = 'doctor';
      }
    }
  }

  // Strict server-side role route enforcement
  if (matchesPrefix(pathname, PATIENT_ONLY_PREFIXES) && role !== 'patient') {
    return redirectToRoleHome(req, role);
  }
  if (matchesPrefix(pathname, DOCTOR_ONLY_PREFIXES) && role !== 'doctor' && role !== 'admin') {
    return redirectToRoleHome(req, role);
  }
  if (matchesPrefix(pathname, ADMIN_ONLY_PREFIXES) && role !== 'admin') {
    return redirectToRoleHome(req, role);
  }

  const res = NextResponse.next();
  if (newAccessToken) {
    const isProd = process.env.NODE_ENV === 'production';
    res.cookies.set(ACCESS_COOKIE, newAccessToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProd,
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    });
    if (newRefreshToken) {
      res.cookies.set(REFRESH_COOKIE, newRefreshToken, {
        httpOnly: true,
        sameSite: 'lax',
        secure: isProd,
        path: '/',
        maxAge: 60 * 60 * 24 * 30,
      });
    }
  }
  return res;
}

export const config = {
  matcher: [
    '/dashboard/:path*',
    '/appointments/book',
    '/wellness/:path*',
    '/ai-wellness/wellness-twin',
    '/ai-wellness/cbt',
    '/profile',
    '/notifications',
    '/settings/privacy',
  ],
};
