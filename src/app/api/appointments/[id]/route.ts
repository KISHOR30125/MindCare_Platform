import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser, recordAuditLog, supabaseNotConfiguredResponse } from '@/lib/auth/session';
import { getSupabaseAnonServerClient, getSupabaseServiceClient } from '@/lib/supabase/clients';
import { getIntegrationStatus } from '@/lib/env';
import { dispatchNotification } from '@/lib/notifications/dispatcher';
import { isValidUuid, sanitizeText } from '@/lib/security/sanitize';

const actionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('accept'),
    note: z.string().max(400).optional(),
  }),
  z.object({
    action: z.literal('reject'),
    note: z.string().max(400).optional(),
  }),
  z.object({
    action: z.literal('cancel'),
    reason: z.string().max(400).optional(),
  }),
  z.object({
    action: z.literal('reschedule'),
    newSlotId: z.string().uuid(),
  }),
  z.object({
    action: z.literal('complete'),
    consultationNotes: z.string().min(2).max(3000),
    followUpRecommendations: z.string().max(1500).optional(),
    shareWithPatient: z.boolean().default(true),
  }),
]);

export async function PATCH(
  req: Request,
  { params }: { params: { id: string } }
) {
  if (!getIntegrationStatus().supabase.configured) {
    return supabaseNotConfiguredResponse();
  }
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!isValidUuid(params.id)) return NextResponse.json({ error: 'Invalid appointment ID' }, { status: 400 });

  const body = await req.json().catch(() => null);
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid request', details: parsed.error.flatten() }, { status: 400 });
  }

  const client = getSupabaseServiceClient() || getSupabaseAnonServerClient(user.accessToken);
  if (!client) return supabaseNotConfiguredResponse();

  if (parsed.data.action === 'accept' || parsed.data.action === 'reject') {
    if (user.role !== 'doctor' && user.role !== 'admin') {
      return NextResponse.json({ error: 'Only doctors can accept or reject appointments.' }, { status: 403 });
    }

    const decision = parsed.data.action === 'accept' ? 'accepted' : 'rejected';
    const { data: updatedAppt, error: respErr } = await client.rpc('respond_appointment_atomic', {
      p_appointment_id: params.id,
      p_doctor_user_id: user.id,
      p_decision: decision,
      p_note: parsed.data.note ? sanitizeText(parsed.data.note, 400) : null,
    });

    if (respErr || !updatedAppt) {
      return NextResponse.json(
        { error: respErr?.message || `Unable to ${parsed.data.action} appointment` },
        { status: 400 }
      );
    }

    // Fetch doctor, slot, and patient registered contact info for notification & MSG91 SMS
    const [docRes, slotRes, patientProfileRes, consentRes] = await Promise.all([
      client.from('doctors').select('display_name').eq('id', updatedAppt.doctor_id).maybeSingle(),
      client.from('appointment_slots').select('slot_start, timezone').eq('id', updatedAppt.slot_id).maybeSingle(),
      client.from('profiles').select('full_name, phone, email').eq('id', updatedAppt.patient_id).maybeSingle(),
      client.from('user_consents').select('allow_sms_reminders, allow_email_reminders').eq('user_id', updatedAppt.patient_id).maybeSingle(),
    ]);

    const doctorName = docRes.data?.display_name || 'Your MindCare Doctor';
    const tz = slotRes.data?.timezone || updatedAppt.timezone || 'Asia/Kolkata';
    const slotDateObj = slotRes.data?.slot_start ? new Date(slotRes.data.slot_start) : null;
    const appointmentDate = slotDateObj
      ? slotDateObj.toLocaleDateString('en-IN', { dateStyle: 'medium', timeZone: tz })
      : 'Scheduled Date';
    const appointmentTime = slotDateObj
      ? slotDateObj.toLocaleTimeString('en-IN', { timeStyle: 'short', timeZone: tz })
      : 'Scheduled Time';

    const patientPhone = updatedAppt.patient_phone || patientProfileRes.data?.phone || null;
    const patientEmail = updatedAppt.patient_email || patientProfileRes.data?.email || null;
    const allowSms = consentRes.data?.allow_sms_reminders ?? true;
    const allowEmail = consentRes.data?.allow_email_reminders ?? true;

    let notificationOutcome = null;

    if (decision === 'accepted') {
      // Atomic deduplication guard so MSG91 SMS is never sent twice for the same acceptance
      let shouldSendSms = false;
      if (allowSms && patientPhone) {
        const { data: smsClaim } = await client
          .from('appointments')
          .update({ acceptance_sms_sent: true })
          .eq('id', updatedAppt.id)
          .eq('acceptance_sms_sent', false)
          .select('id')
          .maybeSingle();
        shouldSendSms = Boolean(smsClaim);
      }

      notificationOutcome = await dispatchNotification({
        userId: updatedAppt.patient_id,
        appointmentId: updatedAppt.id,
        title: `Appointment Accepted (${updatedAppt.booking_code})`,
        message: `Your appointment with ${doctorName} on ${appointmentDate} at ${appointmentTime} has been accepted. Booking ID: ${updatedAppt.booking_code}.`,
        type: 'appointment',
        actionUrl: '/dashboard/patient',
        recipientPhone: patientPhone,
        recipientEmail: patientEmail,
        sendSms: shouldSendSms,
        sendEmail: allowEmail && Boolean(patientEmail),
        templateVariables: {
          doctorName,
          appointmentDate,
          appointmentTime,
          bookingCode: updatedAppt.booking_code,
          patientName: patientProfileRes.data?.full_name || undefined,
        },
      });
    } else {
      notificationOutcome = await dispatchNotification({
        userId: updatedAppt.patient_id,
        appointmentId: updatedAppt.id,
        title: `Appointment Request Declined (${updatedAppt.booking_code})`,
        message: `Your appointment request with ${doctorName} for ${appointmentDate} at ${appointmentTime} was declined. Please choose another available slot.${
          parsed.data.note ? ` Note: ${parsed.data.note}` : ''
        }`,
        type: 'appointment',
        actionUrl: '/doctors',
        recipientEmail: patientEmail,
        sendSms: false,
        sendEmail: allowEmail && Boolean(patientEmail),
      });
    }

    await recordAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: `appointment_${decision}`,
      resourceType: 'appointments',
      resourceId: updatedAppt.id,
      metadata: {
        smsStatus: notificationOutcome?.smsStatus || 'skipped',
      },
    });

    return NextResponse.json({
      appointment: updatedAppt,
      notifications: notificationOutcome,
    });
  }

  if (parsed.data.action === 'cancel') {
    const { data, error } = await client.rpc('cancel_appointment_atomic', {
      p_appointment_id: params.id,
      p_actor_id: user.id,
      p_reason: parsed.data.reason ? sanitizeText(parsed.data.reason, 400) : null,
    });
    if (error || !data) {
      return NextResponse.json({ error: error?.message || 'Unable to cancel appointment' }, { status: 400 });
    }

    await dispatchNotification({
      userId: data.patient_id,
      appointmentId: data.id,
      title: `Appointment Cancelled (${data.booking_code})`,
      message: `Appointment ${data.booking_code} has been cancelled.`,
      type: 'appointment',
      recipientEmail: data.patient_email,
      recipientPhone: data.patient_phone,
      sendEmail: Boolean(data.patient_email),
      sendSms: false,
    });

    await recordAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: 'appointment_cancelled',
      resourceType: 'appointments',
      resourceId: params.id,
    });

    return NextResponse.json({ appointment: data });
  }

  if (parsed.data.action === 'reschedule') {
    const { data, error } = await client.rpc('reschedule_appointment_atomic', {
      p_appointment_id: params.id,
      p_patient_id: user.id,
      p_new_slot_id: parsed.data.newSlotId,
    });
    if (error || !data) {
      return NextResponse.json({ error: error?.message || 'Unable to reschedule appointment' }, { status: 400 });
    }

    await dispatchNotification({
      userId: data.patient_id,
      appointmentId: data.id,
      title: `Appointment Rescheduled (${data.booking_code})`,
      message: `Your appointment has been rescheduled. New booking ID: ${data.booking_code}.`,
      type: 'appointment',
      recipientEmail: data.patient_email,
      recipientPhone: data.patient_phone,
      sendEmail: Boolean(data.patient_email),
      sendSms: false,
    });

    await recordAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: 'appointment_rescheduled',
      resourceType: 'appointments',
      resourceId: data.id,
    });

    return NextResponse.json({ appointment: data });
  }

  // Doctor completes appointment and stores consultation notes
  const { data: appt } = await client.from('appointments').select('*').eq('id', params.id).single();
  if (!appt) return NextResponse.json({ error: 'Appointment not found' }, { status: 404 });

  const { data: doc } = await client.from('doctors').select('id, user_id').eq('id', appt.doctor_id).single();
  if (!doc || doc.user_id !== user.id) {
    return NextResponse.json({ error: 'Only the assigned doctor can complete this appointment' }, { status: 403 });
  }

  await client.from('appointments').update({ status: 'completed' }).eq('id', params.id);
  const { error: noteErr } = await client.from('doctor_notes').insert({
    appointment_id: appt.id,
    doctor_id: doc.id,
    patient_id: appt.patient_id,
    consultation_notes: sanitizeText(parsed.data.consultationNotes, 3000),
    follow_up_recommendations: parsed.data.followUpRecommendations
      ? sanitizeText(parsed.data.followUpRecommendations, 1500)
      : null,
    shared_with_patient: parsed.data.shareWithPatient,
  });

  if (noteErr) return NextResponse.json({ error: noteErr.message }, { status: 500 });

  await dispatchNotification({
    userId: appt.patient_id,
    appointmentId: appt.id,
    title: 'Consultation Follow-up Available',
    message: `Your doctor added consultation follow-up recommendations for appointment ${appt.booking_code}.`,
    type: 'appointment',
    actionUrl: '/dashboard/patient',
  });

  return NextResponse.json({ ok: true });
}
