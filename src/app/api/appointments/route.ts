import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser, recordAuditLog, supabaseNotConfiguredResponse } from '@/lib/auth/session';
import { getSupabaseAnonServerClient, getSupabaseServiceClient } from '@/lib/supabase/clients';
import { getIntegrationStatus } from '@/lib/env';
import { dispatchNotification } from '@/lib/notifications/dispatcher';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';
import { sanitizeText } from '@/lib/security/sanitize';

const createBookingSchema = z.object({
  doctorId: z.string().uuid(),
  slotId: z.string().uuid(),
  consultationType: z.enum(['video', 'audio', 'in_person']),
  reason: z.string().max(600).optional(),
  patientPhone: z.string().max(24).optional(),
  patientEmail: z.string().email().optional(),
  timezone: z.string().default('Asia/Kolkata'),
});

export async function GET() {
  if (!getIntegrationStatus().supabase.configured) {
    return supabaseNotConfiguredResponse();
  }
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const client = getSupabaseServiceClient() || getSupabaseAnonServerClient(user.accessToken);
  if (!client) return supabaseNotConfiguredResponse();

  let query = client
    .from('appointments')
    .select(`
      id, booking_code, patient_id, doctor_id, slot_id, consultation_type, status, reason, timezone,
      cancellation_reason, doctor_response_note, responded_at, acceptance_sms_sent, created_at,
      slot:appointment_slots(slot_start, slot_end, timezone),
      doctor:doctors(id, display_name, specialty, city, qualifications, user_id),
      patient:profiles!appointments_patient_id_fkey(id, full_name, email, phone, city)
    `)
    .order('created_at', { ascending: false });

  if (user.role === 'patient') {
    query = query.eq('patient_id', user.id);
  } else if (user.role === 'doctor') {
    const { data: doc } = await client.from('doctors').select('id').eq('user_id', user.id).single();
    if (!doc) return NextResponse.json({ appointments: [] });
    query = query.eq('doctor_id', doc.id);
  }

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ appointments: data || [] });
}

export async function POST(req: Request) {
  const ip = getClientIp(req);
  const rl = checkRateLimit(`book:${ip}`, 15, 60_000);
  if (!rl.allowed) return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });

  if (!getIntegrationStatus().supabase.configured) {
    return supabaseNotConfiguredResponse();
  }
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (user.role === 'doctor') {
    return NextResponse.json(
      { error: 'Doctors cannot book patient consultations from a doctor account.' },
      { status: 403 }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = createBookingSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid booking data', details: parsed.error.flatten() }, { status: 400 });
  }

  const admin = getSupabaseServiceClient() || getSupabaseAnonServerClient(user.accessToken);
  if (!admin) return supabaseNotConfiguredResponse();

  const { data: appt, error } = await admin.rpc('book_appointment_atomic', {
    p_patient_id: user.id,
    p_doctor_id: parsed.data.doctorId,
    p_slot_id: parsed.data.slotId,
    p_consultation_type: parsed.data.consultationType,
    p_reason: parsed.data.reason ? sanitizeText(parsed.data.reason, 600) : null,
    p_patient_phone: parsed.data.patientPhone || user.phone || null,
    p_patient_email: parsed.data.patientEmail || user.email,
    p_timezone: parsed.data.timezone,
  });

  if (error || !appt) {
    const message = error?.message || 'Unable to confirm appointment';
    const statusCode = message.includes('already been booked') ? 409 : 400;
    return NextResponse.json({ error: message }, { status: statusCode });
  }

  const { data: docInfo } = await admin
    .from('doctors')
    .select('display_name, user_id')
    .eq('id', parsed.data.doctorId)
    .single();

  const notificationOutcome = await dispatchNotification({
    userId: user.id,
    appointmentId: appt.id,
    title: `Appointment Request Submitted (${appt.booking_code})`,
    message: `Your ${parsed.data.consultationType} consultation request with ${docInfo?.display_name || 'your doctor'} is pending doctor acceptance. Booking ID: ${appt.booking_code}.`,
    type: 'appointment',
    actionUrl: '/dashboard/patient',
    recipientEmail: parsed.data.patientEmail || user.email,
    sendSms: false,
    sendEmail: true,
  });

  if (docInfo?.user_id) {
    await dispatchNotification({
      userId: docInfo.user_id,
      appointmentId: appt.id,
      title: `New Appointment Request (${appt.booking_code})`,
      message: `${user.fullName} requested a ${parsed.data.consultationType} consultation. Please accept or reject in your Doctor Dashboard.`,
      type: 'appointment',
      actionUrl: '/dashboard/doctor',
    });
  }

  await recordAuditLog({
    actorId: user.id,
    actorRole: user.role,
    action: 'appointment_booked',
    resourceType: 'appointments',
    resourceId: appt.id,
    metadata: { bookingCode: appt.booking_code, doctorId: parsed.data.doctorId },
    ipAddress: ip,
  });

  return NextResponse.json({ appointment: appt, notifications: notificationOutcome }, { status: 201 });
}
