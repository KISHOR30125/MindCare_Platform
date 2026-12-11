import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser, supabaseNotConfiguredResponse } from '@/lib/auth/session';
import { getSupabaseAnonServerClient, getSupabaseServiceClient } from '@/lib/supabase/clients';
import { getIntegrationStatus } from '@/lib/env';
import { sanitizeText } from '@/lib/security/sanitize';

export const dynamic = 'force-dynamic';

const createRecordSchema = z.object({
  title: z.string().min(2).max(160),
  recordType: z.enum(['summary', 'prescription', 'lab_report', 'assessment', 'other']).default('summary'),
  summary: z.string().min(4).max(4000),
  doctorId: z.string().uuid().optional(),
  sharedWithDoctor: z.boolean().default(false),
});

const patchRecordSchema = z.object({
  id: z.string().uuid(),
  sharedWithDoctor: z.boolean(),
});

export async function GET() {
  if (!getIntegrationStatus().supabase.configured) {
    return supabaseNotConfiguredResponse();
  }
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const client = getSupabaseServiceClient() || getSupabaseAnonServerClient(user.accessToken);
  if (!client) return supabaseNotConfiguredResponse();

  if (user.role === 'patient') {
    const { data, error } = await client
      .from('medical_records')
      .select('*, doctor:doctors(id, display_name, specialty)')
      .eq('patient_id', user.id)
      .order('created_at', { ascending: false });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ records: data || [] });
  }

  if (user.role === 'doctor') {
    const { data: doc } = await client.from('doctors').select('id').eq('user_id', user.id).single();
    if (!doc) return NextResponse.json({ records: [] });

    const { data: appts } = await client
      .from('appointments')
      .select('patient_id')
      .eq('doctor_id', doc.id)
      .in('status', ['pending', 'accepted', 'confirmed', 'completed']);

    const assignedPatientIds = Array.from(
      new Set(((appts || []) as { patient_id: string }[]).map((a) => a.patient_id))
    );

    if (assignedPatientIds.length === 0) {
      return NextResponse.json({ records: [] });
    }

    const { data, error } = await client
      .from('medical_records')
      .select('*, patient:profiles!medical_records_patient_id_fkey(full_name)')
      .eq('shared_with_doctor', true)
      .in('patient_id', assignedPatientIds)
      .order('created_at', { ascending: false });

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ records: data || [] });
  }

  return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
}

export async function POST(req: Request) {
  if (!getIntegrationStatus().supabase.configured) {
    return supabaseNotConfiguredResponse();
  }
  const user = await getSessionUser();
  if (!user || user.role !== 'patient') {
    return NextResponse.json({ error: 'Only patients can create personal medical records.' }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = createRecordSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid medical record input' }, { status: 400 });
  }

  const client = getSupabaseServiceClient() || getSupabaseAnonServerClient(user.accessToken);
  if (!client) return supabaseNotConfiguredResponse();

  const { data, error } = await client
    .from('medical_records')
    .insert({
      patient_id: user.id,
      doctor_id: parsed.data.doctorId || null,
      title: sanitizeText(parsed.data.title, 160),
      record_type: parsed.data.recordType,
      summary: sanitizeText(parsed.data.summary, 4000),
      shared_with_doctor: parsed.data.sharedWithDoctor,
    })
    .select('*')
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ record: data }, { status: 201 });
}

export async function PATCH(req: Request) {
  if (!getIntegrationStatus().supabase.configured) {
    return supabaseNotConfiguredResponse();
  }
  const user = await getSessionUser();
  if (!user || user.role !== 'patient') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = patchRecordSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid input' }, { status: 400 });

  const client = getSupabaseServiceClient() || getSupabaseAnonServerClient(user.accessToken);
  if (!client) return supabaseNotConfiguredResponse();

  const { data, error } = await client
    .from('medical_records')
    .update({ shared_with_doctor: parsed.data.sharedWithDoctor })
    .eq('id', parsed.data.id)
    .eq('patient_id', user.id)
    .select('*')
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ record: data });
}
