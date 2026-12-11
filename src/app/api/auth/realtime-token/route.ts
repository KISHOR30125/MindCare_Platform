import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getIntegrationStatus } from '@/lib/env';

export const dynamic = 'force-dynamic';

// Returns the authenticated user's short-lived access token strictly to their own
// authenticated browser session so Supabase Realtime can enforce RLS over websockets.
export async function GET() {
  if (!getIntegrationStatus().supabase.configured) {
    return NextResponse.json({ token: null, configured: false });
  }
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ token: null, configured: true }, { status: 401 });
  }
  return NextResponse.json({
    token: user.accessToken,
    userId: user.id,
    role: user.role,
  });
}
