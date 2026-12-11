import { NextResponse } from 'next/server';
import { getSupabaseServiceClient } from '@/lib/supabase/clients';
import { getIntegrationStatus } from '@/lib/env';
import { dispatchNotification } from '@/lib/notifications/dispatcher';

export const dynamic = 'force-dynamic';

async function handleReminders(req: Request) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = req.headers.get('authorization');
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized cron call' }, { status: 401 });
  }

  if (!getIntegrationStatus().supabase.configured) {
    return NextResponse.json({ error: 'Supabase not configured' }, { status: 503 });
  }

  const admin = getSupabaseServiceClient();
  if (!admin) {
    return NextResponse.json({ error: 'SUPABASE_SERVICE_ROLE_KEY is required' }, { status: 503 });
  }

  const now = new Date();
  const in24h = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
  const in1h = new Date(now.getTime() + 60 * 60 * 1000).toISOString();

  const { data: upcoming, error } = await admin
    .from('appointments')
    .select(`
      id, booking_code, patient_id, patient_phone, patient_email, reminder_24h_sent, reminder_1h_sent,
      slot:appointment_slots!inner(slot_start),
      doctor:doctors(display_name)
    `)
    .in('status', ['accepted', 'confirmed']);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  let sent24h = 0;
  let sent1h = 0;

  for (const row of upcoming || []) {
    const slotObj = Array.isArray(row.slot) ? row.slot[0] : row.slot;
    const docObj = Array.isArray(row.doctor) ? row.doctor[0] : row.doctor;
    const slotStart = slotObj?.slot_start as string | undefined;
    if (!slotStart) continue;

    // Fetch patient notification preferences (default to true if consent row absent)
    const { data: consent } = await admin
      .from('user_consents')
      .select('allow_sms_reminders, allow_email_reminders')
      .eq('user_id', row.patient_id)
      .maybeSingle();

    const allowSms = consent?.allow_sms_reminders ?? true;
    const allowEmail = consent?.allow_email_reminders ?? true;

    if (!row.reminder_24h_sent && slotStart <= in24h && slotStart > now.toISOString()) {
      // Atomic claim prevents duplicate notifications when multiple schedulers overlap
      const { data: claimed24 } = await admin
        .from('appointments')
        .update({ reminder_24h_sent: true })
        .eq('id', row.id)
        .eq('reminder_24h_sent', false)
        .select('id')
        .maybeSingle();

      if (claimed24) {
        await dispatchNotification({
          userId: row.patient_id,
          appointmentId: row.id,
          title: `24-Hour Reminder: ${row.booking_code}`,
          message: `Reminder: You have a consultation with ${docObj?.display_name || 'your doctor'} within 24 hours.`,
          type: 'reminder',
          actionUrl: '/dashboard/patient',
          recipientEmail: row.patient_email,
          recipientPhone: row.patient_phone,
          sendEmail: allowEmail && Boolean(row.patient_email),
          sendSms: allowSms && Boolean(row.patient_phone),
        });
        sent24h += 1;
      }
    }

    if (!row.reminder_1h_sent && slotStart <= in1h && slotStart > now.toISOString()) {
      const { data: claimed1h } = await admin
        .from('appointments')
        .update({ reminder_1h_sent: true })
        .eq('id', row.id)
        .eq('reminder_1h_sent', false)
        .select('id')
        .maybeSingle();

      if (claimed1h) {
        await dispatchNotification({
          userId: row.patient_id,
          appointmentId: row.id,
          title: `1-Hour Reminder: ${row.booking_code}`,
          message: `Your MindCare consultation with ${docObj?.display_name || 'your doctor'} starts within 1 hour.`,
          type: 'reminder',
          actionUrl: '/dashboard/patient',
          recipientEmail: row.patient_email,
          recipientPhone: row.patient_phone,
          sendEmail: allowEmail && Boolean(row.patient_email),
          sendSms: allowSms && Boolean(row.patient_phone),
        });
        sent1h += 1;
      }
    }
  }

  return NextResponse.json({ ok: true, sent24h, sent1h, checkedAt: now.toISOString() });
}

// Vercel Cron invokes endpoints via GET
export async function GET(req: Request) {
  return handleReminders(req);
}

// External schedulers / Supabase pg_cron / GitHub Actions can invoke via POST
export async function POST(req: Request) {
  return handleReminders(req);
}
