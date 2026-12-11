import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser, recordAuditLog, supabaseNotConfiguredResponse } from '@/lib/auth/session';
import { getSupabaseServiceClient } from '@/lib/supabase/clients';
import { getIntegrationStatus } from '@/lib/env';

const schema = z.object({
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

export async function POST(req: Request) {
  if (!getIntegrationStatus().supabase.configured) {
    return supabaseNotConfiguredResponse();
  }

  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json(
      { error: 'Recovery session expired or missing. Please request a new password reset link.' },
      { status: 401 }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Invalid password' }, { status: 400 });
  }

  const admin = getSupabaseServiceClient();
  if (!admin) {
    return NextResponse.json(
      { error: 'SUPABASE_SERVICE_ROLE_KEY is required on the server to complete password reset.' },
      { status: 503 }
    );
  }

  const { error } = await admin.auth.admin.updateUserById(user.id, {
    password: parsed.data.password,
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  await recordAuditLog({
    actorId: user.id,
    actorRole: user.role,
    action: 'password_reset_completed',
    resourceType: 'auth',
    resourceId: user.id,
  });

  return NextResponse.json({ ok: true, message: 'Password updated successfully.' });
}
