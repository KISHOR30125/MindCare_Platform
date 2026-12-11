/**
 * MindCare — Live Supabase Database & Auth Integration Test
 * Requires .env.local (or env vars) with real Supabase credentials and all 4 migrations applied.
 * Run: npm run test:db
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadEnvLocal() {
  const envPath = path.join(__dirname, '..', '.env.local');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (!process.env[key]) process.env[key] = val;
  }
}

loadEnvLocal();

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !anonKey || !serviceKey || url.includes('your-project-ref')) {
  console.error(
    'MISSING_ENV: Configure NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in .env.local before running npm run test:db.'
  );
  process.exit(1);
}

const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

async function main() {
  const stamp = Date.now();
  const patientEmail = `mc.patient.${stamp}@example.com`;
  const doctorEmail = `mc.doctor.${stamp}@example.com`;
  const password = `MindCare#${stamp}`;

  let patientId = null;
  let doctorUserId = null;
  let doctorRowId = null;

  try {
    console.log('1. Checking Supabase connectivity & core tables...');
    for (const tbl of [
      'profiles',
      'patients',
      'doctors',
      'appointments',
      'appointment_slots',
      'doctor_availability',
      'chatbot_conversations',
      'chatbot_messages',
      'medical_records',
      'mood_entries',
      'journal_entries',
      'wellness_goals',
      'notifications',
      'hospitals',
      'helplines',
    ]) {
      const { error } = await admin.from(tbl).select('id').limit(1);
      assert(!error, `Table ${tbl} check failed: ${error?.message}`);
    }
    console.log('   OK: All core tables reachable.');

    console.log('2. Testing patient creation, profile & login...');
    const { data: pUser, error: pErr } = await admin.auth.admin.createUser({
      email: patientEmail,
      password,
      email_confirm: true,
      user_metadata: { full_name: 'Test Patient', role: 'patient', preferred_language: 'en' },
    });
    assert(!pErr && pUser.user, `Create patient failed: ${pErr?.message}`);
    patientId = pUser.user.id;

    const patientClient = createClient(url, anonKey, { auth: { persistSession: false } });
    const { data: pLogin, error: pLoginErr } = await patientClient.auth.signInWithPassword({
      email: patientEmail,
      password,
    });
    assert(!pLoginErr && pLogin.session, `Patient login failed: ${pLoginErr?.message}`);

    const authedPatient = createClient(url, anonKey, {
      auth: { persistSession: false },
      global: { headers: { Authorization: `Bearer ${pLogin.session.access_token}` } },
    });

    const { data: profileRow, error: profErr } = await authedPatient
      .from('profiles')
      .select('id, role')
      .eq('id', patientId)
      .single();
    assert(!profErr && profileRow?.role === 'patient', 'Patient profile missing or wrong role');

    console.log('3. Testing privilege escalation guard (patient cannot become admin)...');
    const { error: escErr } = await authedPatient
      .from('profiles')
      .update({ role: 'admin' })
      .eq('id', patientId);
    assert(Boolean(escErr), 'Privilege escalation should be blocked by database trigger/RLS!');

    console.log('4. Testing Mood Tracker, Private Journal & Wellness Goals (RLS)...');
    const { error: moodErr } = await authedPatient.from('mood_entries').insert({
      user_id: patientId,
      mood_label: 'calm',
      mood_score: 8,
      stress_level: 3,
      sleep_hours: 7.5,
    });
    assert(!moodErr, `Mood insert failed: ${moodErr?.message}`);

    const { data: jData, error: jErr } = await authedPatient
      .from('journal_entries')
      .insert({ user_id: patientId, title: 'Integration Check', content: 'Private test note' })
      .select('id')
      .single();
    assert(!jErr && jData?.id, `Journal insert failed: ${jErr?.message}`);

    const { error: gErr } = await authedPatient.from('wellness_goals').insert({
      user_id: patientId,
      title: '10 minute walk',
      category: 'exercise',
    });
    assert(!gErr, `Wellness goal insert failed: ${gErr?.message}`);

    console.log('5. Testing doctor registration, verification & atomic booking/reschedule/cancel...');
    const { data: dUser, error: dErr } = await admin.auth.admin.createUser({
      email: doctorEmail,
      password,
      email_confirm: true,
      user_metadata: { full_name: 'Dr. Test Care', role: 'doctor', preferred_language: 'en' },
    });
    assert(!dErr && dUser.user, `Create doctor failed: ${dErr?.message}`);
    doctorUserId = dUser.user.id;

    const { data: docRow, error: docInsErr } = await admin
      .from('doctors')
      .insert({
        user_id: doctorUserId,
        display_name: 'Dr. Test Care',
        qualifications: 'MD Psychiatry',
        specialty: 'Psychiatry',
        license_number: `TEST-${stamp}`,
        city: 'Bengaluru',
        verification_status: 'verified',
      })
      .select('id')
      .single();
    assert(!docInsErr && docRow?.id, `Doctor row insert failed: ${docInsErr?.message}`);
    doctorRowId = docRow.id;

    const slot1Start = new Date(Date.now() + 48 * 3600 * 1000);
    const slot1End = new Date(slot1Start.getTime() + 30 * 60 * 1000);
    const slot2Start = new Date(Date.now() + 72 * 3600 * 1000);
    const slot2End = new Date(slot2Start.getTime() + 30 * 60 * 1000);

    const { data: slots, error: sErr } = await admin
      .from('appointment_slots')
      .insert([
        {
          doctor_id: doctorRowId,
          slot_start: slot1Start.toISOString(),
          slot_end: slot1End.toISOString(),
          consultation_type: 'video',
          is_available: true,
        },
        {
          doctor_id: doctorRowId,
          slot_start: slot2Start.toISOString(),
          slot_end: slot2End.toISOString(),
          consultation_type: 'video',
          is_available: true,
        },
      ])
      .select('id');
    assert(!sErr && slots?.length === 2, `Slot creation failed: ${sErr?.message}`);

    const { data: appt, error: bookErr } = await admin.rpc('book_appointment_atomic', {
      p_patient_id: patientId,
      p_doctor_id: doctorRowId,
      p_slot_id: slots[0].id,
      p_consultation_type: 'video',
      p_reason: 'Integration test booking',
    });
    assert(!bookErr && appt?.id && appt.status === 'pending', `Atomic booking failed: ${bookErr?.message}`);

    // Doctor accepts booking
    const { data: accepted, error: accErr } = await admin.rpc('respond_appointment_atomic', {
      p_appointment_id: appt.id,
      p_doctor_user_id: doctorUserId,
      p_decision: 'accepted',
      p_note: 'Confirmed for video consultation',
    });
    assert(!accErr && accepted?.status === 'accepted', `Doctor accept failed: ${accErr?.message}`);

    // Concurrent double-booking check
    const { error: doubleErr } = await admin.rpc('book_appointment_atomic', {
      p_patient_id: patientId,
      p_doctor_id: doctorRowId,
      p_slot_id: slots[0].id,
      p_consultation_type: 'video',
    });
    assert(Boolean(doubleErr), 'Double booking on same slot should fail!');

    // Reschedule
    const { data: resched, error: reschedErr } = await admin.rpc('reschedule_appointment_atomic', {
      p_appointment_id: accepted.id,
      p_patient_id: patientId,
      p_new_slot_id: slots[1].id,
    });
    assert(!reschedErr && resched?.id, `Reschedule failed: ${reschedErr?.message}`);

    // Cancel
    const { data: cancelled, error: cancelErr } = await admin.rpc('cancel_appointment_atomic', {
      p_appointment_id: resched.id,
      p_actor_id: patientId,
      p_reason: 'Test cleanup',
    });
    assert(!cancelErr && cancelled?.status === 'cancelled', `Cancel failed: ${cancelErr?.message}`);

    // Logout test
    const { error: logoutErr } = await authedPatient.auth.signOut();
    assert(!logoutErr, `Sign out failed: ${logoutErr?.message}`);

    console.log('ALL LIVE SUPABASE DATABASE & AUTH INTEGRATION TESTS PASSED!');
  } finally {
    // Cleanup synthetic test records
    if (doctorRowId) {
      await admin.from('appointments').delete().eq('doctor_id', doctorRowId);
      await admin.from('appointment_slots').delete().eq('doctor_id', doctorRowId);
      await admin.from('doctors').delete().eq('id', doctorRowId);
    }
    if (patientId) await admin.auth.admin.deleteUser(patientId).catch(() => {});
    if (doctorUserId) await admin.auth.admin.deleteUser(doctorUserId).catch(() => {});
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
