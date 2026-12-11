import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser, supabaseNotConfiguredResponse } from '@/lib/auth/session';
import { getSupabaseAnonServerClient, getSupabaseServiceClient } from '@/lib/supabase/clients';
import { getIntegrationStatus } from '@/lib/env';
import { sanitizeText } from '@/lib/security/sanitize';

export const dynamic = 'force-dynamic';

const cbtSchema = z.object({
  moduleSlug: z.string().min(2).max(80),
  situation: z.string().min(2).max(500),
  emotion: z.string().min(2).max(200),
  automaticThought: z.string().min(2).max(1500),
  balancedReframe: z.string().max(1500).optional(),
  aiExplanation: z.string().max(4000).optional(),
});

export async function GET() {
  if (!getIntegrationStatus().supabase.configured) {
    return supabaseNotConfiguredResponse();
  }
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const client = getSupabaseServiceClient() || getSupabaseAnonServerClient(user.accessToken);
  if (!client) return supabaseNotConfiguredResponse();

  const { data, error } = await client
    .from('cbt_exercises')
    .select('*')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(30);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ exercises: data || [] });
}

export async function POST(req: Request) {
  if (!getIntegrationStatus().supabase.configured) {
    return supabaseNotConfiguredResponse();
  }
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json().catch(() => null);
  const parsed = cbtSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid CBT exercise data' }, { status: 400 });
  }

  const client = getSupabaseServiceClient() || getSupabaseAnonServerClient(user.accessToken);
  if (!client) return supabaseNotConfiguredResponse();

  const { data, error } = await client
    .from('cbt_exercises')
    .insert({
      user_id: user.id,
      module_slug: sanitizeText(parsed.data.moduleSlug, 80),
      situation: sanitizeText(parsed.data.situation, 500),
      emotion: sanitizeText(parsed.data.emotion, 200),
      automatic_thought: sanitizeText(parsed.data.automaticThought, 1500),
      balanced_reframe: parsed.data.balancedReframe ? sanitizeText(parsed.data.balancedReframe, 1500) : null,
      ai_explanation: parsed.data.aiExplanation ? sanitizeText(parsed.data.aiExplanation, 4000) : null,
      completed: true,
    })
    .select('*')
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ exercise: data }, { status: 201 });
}
