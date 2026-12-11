'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  BadgeCheck,
  Bell,
  CalendarCheck,
  CalendarPlus,
  CheckCircle2,
  Clock,
  FileCheck,
  History,
  Settings,
  ShieldAlert,
  Stethoscope,
  Trash2,
  User,
  XCircle,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { SetupNotice } from '@/components/SetupNotice';
import { RoleGuard } from '@/components/RoleGuard';
import { useRealtimeDashboardRefresh } from '@/lib/supabase/realtime';

interface DoctorData {
  id: string;
  display_name: string;
  qualifications: string;
  specialty: string;
  experience_years: number | null;
  city: string;
  clinic_address: string | null;
  consultation_fee: number | null;
  bio: string | null;
  verification_status: string;
}

interface DoctorSlot {
  id: string;
  slot_start: string;
  consultation_type: string;
  is_available: boolean;
}

interface AppointmentItem {
  id: string;
  booking_code: string;
  consultation_type: string;
  status: string;
  reason: string | null;
  doctor_response_note?: string | null;
  patient?: { full_name: string; email: string; phone?: string | null; city?: string | null } | null;
  slot?: { slot_start: string; timezone?: string } | null;
}

export default function DoctorDashboardPage() {
  const { user, pushToast, supabaseConfigured } = useApp();
  const [doctor, setDoctor] = useState<DoctorData | null>(null);
  const [appointments, setAppointments] = useState<AppointmentItem[]>([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [consentedSummaries, setConsentedSummaries] = useState<
    { id: string; concerns_summary: string; questions_to_ask: string[]; patient?: { full_name: string } }[]
  >([]);
  const [consentedMoods, setConsentedMoods] = useState<
    {
      patientId: string;
      moods: { entry_date: string; mood_label: string; mood_score: number; stress_level: number }[];
    }[]
  >([]);
  const [sharedMedicalRecords, setSharedMedicalRecords] = useState<
    { id: string; title: string; summary: string; patient?: { full_name: string } }[]
  >([]);

  const [tab, setTab] = useState<'requests' | 'upcoming' | 'history' | 'availability' | 'profile'>('requests');
  const [slotStart, setSlotStart] = useState('');
  const [slotDuration, setSlotDuration] = useState('30');
  const [slotType, setSlotType] = useState<'video' | 'audio' | 'in_person'>('video');
  const [slots, setSlots] = useState<DoctorSlot[]>([]);

  const [bioEdit, setBioEdit] = useState('');
  const [feeEdit, setFeeEdit] = useState('');
  const [clinicEdit, setClinicEdit] = useState('');
  const [cityEdit, setCityEdit] = useState('');

  const [activeApptId, setActiveApptId] = useState<string | null>(null);
  const [consultNotes, setConsultNotes] = useState('');
  const [followUp, setFollowUp] = useState('');
  const [busyApptId, setBusyApptId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!user || (user.role !== 'doctor' && user.role !== 'admin')) return;
    const [docRes, apptRes, patRes, notifRes, medRes] = await Promise.all([
      fetch('/api/doctors?mine=true'),
      fetch('/api/appointments'),
      fetch('/api/doctor-patient-data'),
      fetch('/api/notifications'),
      fetch('/api/medical-records'),
    ]);
    if (docRes.ok) {
      const d = await docRes.json();
      const doc = d.doctors?.[0] || null;
      setDoctor(doc);
      if (doc) {
        setBioEdit(doc.bio || '');
        setFeeEdit(doc.consultation_fee !== null ? String(doc.consultation_fee) : '');
        setClinicEdit(doc.clinic_address || '');
        setCityEdit(doc.city || '');
        const slotRes = await fetch(`/api/doctors/${doc.id}?includeBooked=true`);
        if (slotRes.ok) {
          const sd = await slotRes.json();
          setSlots(sd.slots || []);
        }
      }
    }
    if (apptRes.ok) {
      const d = await apptRes.json();
      setAppointments(d.appointments || []);
    }
    if (patRes.ok) {
      const d = await patRes.json();
      setConsentedSummaries(d.summaries || []);
      setConsentedMoods(d.consentedMoods || []);
    }
    if (notifRes.ok) {
      const d = await notifRes.json();
      setUnreadNotifications(
        (d.notifications || []).filter((n: { is_read: boolean }) => !n.is_read).length
      );
    }
    if (medRes.ok) {
      const d = await medRes.json();
      setSharedMedicalRecords(d.records || []);
    }
  }, [user]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Real-time listener for new patient booking requests & notifications
  const handleRealtime = useCallback(() => {
    loadData();
  }, [loadData]);
  useRealtimeDashboardRefresh(
    user && (user.role === 'doctor' || user.role === 'admin') ? user.id : undefined,
    handleRealtime
  );

  async function respondAppointment(apptId: string, decision: 'accept' | 'reject') {
    const note =
      decision === 'reject'
        ? prompt('Optional note to patient for declining this slot:') || undefined
        : undefined;
    setBusyApptId(apptId);
    try {
      const res = await fetch(`/api/appointments/${apptId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: decision, note }),
      });
      const d = await res.json();
      if (!res.ok) {
        pushToast('error', d.error || `Failed to ${decision} appointment.`);
        return;
      }
      if (decision === 'accept') {
        const smsDetail = d.notifications?.details?.find((l: string) => l.includes('SMS'));
        pushToast(
          'success',
          `Appointment accepted!${smsDetail ? ` (${smsDetail})` : ''}`
        );
      } else {
        pushToast('info', 'Appointment declined and slot released.');
      }
      loadData();
    } finally {
      setBusyApptId(null);
    }
  }

  async function addSlot(e: React.FormEvent) {
    e.preventDefault();
    if (!doctor || !slotStart) return;
    const start = new Date(slotStart);
    const end = new Date(start.getTime() + Number(slotDuration) * 60_000);
    const res = await fetch(`/api/doctors/${doctor.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        newSlot: {
          slotStart: start.toISOString(),
          slotEnd: end.toISOString(),
          consultationType: slotType,
          timezone: 'Asia/Kolkata',
        },
      }),
    });
    if (res.ok) {
      pushToast('success', 'Availability slot published.');
      setSlotStart('');
      loadData();
    } else {
      const d = await res.json();
      pushToast('error', d.error || 'Could not add slot');
    }
  }

  async function removeSlot(slotId: string) {
    if (!doctor) return;
    const res = await fetch(`/api/doctors/${doctor.id}?slotId=${slotId}`, { method: 'DELETE' });
    if (res.ok) {
      pushToast('info', 'Slot removed.');
      loadData();
    } else {
      pushToast('error', 'Could not remove slot.');
    }
  }

  async function saveDoctorProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!doctor) return;
    const res = await fetch(`/api/doctors/${doctor.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bio: bioEdit,
        city: cityEdit,
        clinicAddress: clinicEdit,
        consultationFee: feeEdit ? Number(feeEdit) : undefined,
      }),
    });
    if (res.ok) {
      pushToast('success', 'Doctor profile updated.');
      loadData();
    } else {
      const d = await res.json();
      pushToast('error', d.error || 'Could not update profile.');
    }
  }

  async function submitConsultationNotes(e: React.FormEvent) {
    e.preventDefault();
    if (!activeApptId) return;
    const res = await fetch(`/api/appointments/${activeApptId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'complete',
        consultationNotes: consultNotes,
        followUpRecommendations: followUp,
        shareWithPatient: true,
      }),
    });
    if (res.ok) {
      pushToast('success', 'Consultation completed and notes saved.');
      setActiveApptId(null);
      setConsultNotes('');
      setFollowUp('');
      loadData();
    } else {
      const d = await res.json();
      pushToast('error', d.error || 'Failed to save notes');
    }
  }

  if (!supabaseConfigured) {
    return (
      <div className="max-w-4xl mx-auto p-6">
        <SetupNotice
          title="Supabase Setup Required"
          message="Configure Supabase credentials in .env.local to access the Doctor Dashboard."
        />
      </div>
    );
  }

  const pendingRequests = appointments.filter((a) => a.status === 'pending');
  const upcomingAccepted = appointments.filter((a) =>
    ['accepted', 'confirmed', 'rescheduled'].includes(a.status)
  );
  const historyList = appointments.filter((a) =>
    ['completed', 'rejected', 'cancelled'].includes(a.status)
  );

  const doctorTabs = [
    { id: 'requests' as const, label: `Requests (${pendingRequests.length})`, icon: Clock },
    { id: 'upcoming' as const, label: `Upcoming (${upcomingAccepted.length})`, icon: CalendarCheck },
    { id: 'history' as const, label: `History (${historyList.length})`, icon: History },
    { id: 'availability' as const, label: `Availability (${slots.length})`, icon: CalendarPlus },
    { id: 'profile' as const, label: 'Profile & Credentials', icon: User },
  ];

  return (
    <RoleGuard allowedRoles={['doctor', 'admin']}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        {/* Doctor Header */}
        <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-gradient-to-r from-tealcare-700 via-brand-700 to-slate-800 text-white p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-soft">
          <div className="space-y-1.5">
            <p className="text-xs uppercase tracking-wider text-white/80 font-semibold">
              Dedicated Doctor Care Dashboard
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl sm:text-3xl font-bold">
                {doctor?.display_name || user?.fullName}
              </h1>
              {doctor?.verification_status === 'verified' ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-white/20 px-3 py-0.5 text-xs font-semibold">
                  <BadgeCheck className="w-4 h-4" /> Verified Doctor
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/20 border border-amber-200/40 px-3 py-0.5 text-xs font-semibold">
                  <Clock className="w-3.5 h-3.5" /> {doctor?.verification_status || 'Pending Verification'}
                </span>
              )}
            </div>
            <p className="text-sm text-white/85">
              {doctor?.specialty || 'Mental Health Professional'} • {doctor?.qualifications || ''}{' '}
              {doctor?.experience_years !== null && doctor?.experience_years !== undefined
                ? `• ${doctor.experience_years} yrs exp`
                : ''}{' '}
              {doctor?.city ? `• ${doctor.city}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              href="/notifications"
              className="rounded-xl bg-white/15 hover:bg-white/25 px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Bell className="w-3.5 h-3.5" /> Notifications ({unreadNotifications})
            </Link>
            <Link
              href="/profile"
              className="rounded-xl bg-white/15 hover:bg-white/25 px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Settings className="w-3.5 h-3.5" /> Account Settings
            </Link>
          </div>
        </div>

        {doctor && doctor.verification_status !== 'verified' && (
          <div className="rounded-2xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-4 flex items-start gap-3 text-sm text-amber-900 dark:text-amber-200">
            <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" />
            <p>
              Your profile is currently <strong>{doctor.verification_status}</strong>. You will
              appear in the public Doctor Directory once an administrator verifies your credentials.
            </p>
          </div>
        )}

        {/* Doctor Statistics */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-2xl border border-amber-200 dark:border-amber-900 bg-white dark:bg-slate-900 p-4 space-y-1">
            <span className="text-xs text-slate-500">Pending Requests</span>
            <p className="text-2xl font-bold text-amber-600">{pendingRequests.length}</p>
          </div>
          <div className="rounded-2xl border border-tealcare-200 dark:border-tealcare-900 bg-white dark:bg-slate-900 p-4 space-y-1">
            <span className="text-xs text-slate-500">Upcoming Accepted</span>
            <p className="text-2xl font-bold text-tealcare-600">{upcomingAccepted.length}</p>
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1">
            <span className="text-xs text-slate-500">Completed / Past</span>
            <p className="text-2xl font-bold">{historyList.length}</p>
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1">
            <span className="text-xs text-slate-500">Open Slots</span>
            <p className="text-2xl font-bold text-brand-600">
              {slots.filter((s) => s.is_available).length}
            </p>
          </div>
        </div>

        {/* Dedicated Doctor Navigation Tabs */}
        <nav
          aria-label="Doctor workspace navigation"
          className="flex flex-wrap gap-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3"
        >
          {doctorTabs.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                  tab === item.id
                    ? 'bg-tealcare-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Tab 1: Appointment Requests (Accept / Reject) */}
        {tab === 'requests' && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold flex items-center gap-2">
                <Stethoscope className="w-5 h-5 text-amber-500" /> Incoming Appointment Requests
              </h2>
              <span className="text-xs text-slate-500">
                Accepting triggers automatic patient notification & MSG91 SMS
              </span>
            </div>
            {pendingRequests.length === 0 ? (
              <p className="text-sm text-slate-500 py-6 text-center">
                No pending appointment requests right now.
              </p>
            ) : (
              <div className="space-y-3">
                {pendingRequests.map((a) => (
                  <div
                    key={a.id}
                    className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/30 dark:bg-slate-950 p-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-brand-600">
                          {a.booking_code}
                        </span>
                        <span className="rounded-full bg-amber-100 text-amber-800 px-2.5 py-0.5 text-[11px] font-semibold uppercase">
                          Pending
                        </span>
                      </div>
                      <p className="text-sm font-semibold">
                        Patient: {a.patient?.full_name || 'Patient'}
                        {a.patient?.phone ? ` • ${a.patient.phone}` : ''}
                      </p>
                      <p className="text-xs text-slate-500">
                        {a.slot?.slot_start ? new Date(a.slot.slot_start).toLocaleString() : ''} •{' '}
                        {a.consultation_type.replace('_', ' ')}
                      </p>
                      {a.reason && (
                        <p className="text-xs text-slate-700 dark:text-slate-300">
                          Reason: {a.reason}
                        </p>
                      )}
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={busyApptId === a.id}
                        onClick={() => respondAppointment(a.id, 'accept')}
                        className="rounded-xl bg-tealcare-600 hover:bg-tealcare-700 disabled:opacity-50 text-white px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <CheckCircle2 className="w-4 h-4" /> Accept
                      </button>
                      <button
                        type="button"
                        disabled={busyApptId === a.id}
                        onClick={() => respondAppointment(a.id, 'reject')}
                        className="rounded-xl border border-rose-300 text-rose-600 hover:bg-rose-50 disabled:opacity-50 px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <XCircle className="w-4 h-4" /> Reject
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 2: Upcoming Accepted Appointments */}
        {tab === 'upcoming' && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <h2 className="text-lg font-semibold">Upcoming Accepted Consultations</h2>
            {upcomingAccepted.length === 0 ? (
              <p className="text-sm text-slate-500">No upcoming accepted consultations.</p>
            ) : (
              <div className="space-y-3">
                {upcomingAccepted.map((a) => (
                  <div
                    key={a.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono text-xs font-bold text-brand-600 mr-2">
                          {a.booking_code}
                        </span>
                        <span className="text-sm font-semibold">
                          {a.patient?.full_name || 'Patient'}
                        </span>
                        {a.patient?.phone && (
                          <span className="text-xs text-slate-500 ml-2">({a.patient.phone})</span>
                        )}
                      </div>
                      <span className="rounded-full bg-tealcare-100 text-tealcare-800 dark:bg-tealcare-950/60 dark:text-tealcare-300 px-2.5 py-0.5 text-[11px] font-semibold uppercase">
                        {a.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500">
                      {a.slot?.slot_start ? new Date(a.slot.slot_start).toLocaleString() : ''} •{' '}
                      {a.consultation_type.replace('_', ' ')}
                    </p>
                    {a.reason && (
                      <p className="text-xs text-slate-700 dark:text-slate-300">
                        Consultation Focus: {a.reason}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => setActiveApptId(a.id)}
                      className="rounded-lg bg-brand-600 text-white px-3 py-1.5 text-xs font-semibold"
                    >
                      Add Consultation Notes & Complete
                    </button>
                  </div>
                ))}
              </div>
            )}

            {activeApptId && (
              <form
                onSubmit={submitConsultationNotes}
                className="rounded-2xl border border-brand-200 bg-brand-50/40 dark:bg-slate-950 p-4 space-y-3"
              >
                <h3 className="text-sm font-semibold">Consultation Notes & Follow-Up</h3>
                <textarea
                  required
                  rows={3}
                  value={consultNotes}
                  onChange={(e) => setConsultNotes(e.target.value)}
                  placeholder="Enter consultation summary..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 text-sm"
                />
                <textarea
                  rows={2}
                  value={followUp}
                  onChange={(e) => setFollowUp(e.target.value)}
                  placeholder="Follow-up recommendations..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 text-sm"
                />
                <div className="flex gap-2">
                  <button
                    type="submit"
                    className="rounded-xl bg-tealcare-600 text-white px-4 py-2 text-xs font-semibold"
                  >
                    Save & Complete Appointment
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveApptId(null)}
                    className="rounded-xl border px-4 py-2 text-xs"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* Tab 3: Appointment History */}
        {tab === 'history' && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <h2 className="text-lg font-semibold">Appointment History</h2>
            {historyList.length === 0 ? (
              <p className="text-sm text-slate-500">No completed, rejected, or cancelled history yet.</p>
            ) : (
              <div className="space-y-3">
                {historyList.map((a) => (
                  <div
                    key={a.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 flex items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <span className="font-mono font-bold text-brand-600 mr-2">
                        {a.booking_code}
                      </span>
                      <span className="font-semibold">{a.patient?.full_name || 'Patient'}</span>
                      <p className="text-slate-500 mt-0.5">
                        {a.slot?.slot_start ? new Date(a.slot.slot_start).toLocaleString() : ''} •{' '}
                        {a.consultation_type.replace('_', ' ')}
                      </p>
                    </div>
                    <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 font-semibold uppercase">
                      {a.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 4: Availability & Slot Management */}
        {tab === 'availability' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
              <h2 className="text-lg font-semibold flex items-center gap-2">
                <CalendarPlus className="w-5 h-5 text-tealcare-600" /> Add Appointment Slot
              </h2>
              <form onSubmit={addSlot} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Start Date & Time</label>
                  <input
                    type="datetime-local"
                    required
                    value={slotStart}
                    onChange={(e) => setSlotStart(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">Duration (min)</label>
                    <select
                      value={slotDuration}
                      onChange={(e) => setSlotDuration(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                    >
                      <option value="30">30 min</option>
                      <option value="45">45 min</option>
                      <option value="60">60 min</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Consultation Type</label>
                    <select
                      value={slotType}
                      onChange={(e) =>
                        setSlotType(e.target.value as 'video' | 'audio' | 'in_person')
                      }
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                    >
                      <option value="video">Video</option>
                      <option value="audio">Audio</option>
                      <option value="in_person">In-Person</option>
                    </select>
                  </div>
                </div>
                <button
                  type="submit"
                  className="w-full rounded-xl bg-tealcare-600 hover:bg-tealcare-700 text-white py-2.5 text-sm font-semibold"
                >
                  Publish Slot
                </button>
              </form>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3">
              <h2 className="text-lg font-semibold">Published Slots ({slots.length})</h2>
              {slots.length === 0 ? (
                <p className="text-sm text-slate-500">No upcoming slots published yet.</p>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {slots.map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between rounded-xl bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
                    >
                      <span>
                        {new Date(s.slot_start).toLocaleString()} •{' '}
                        {s.consultation_type.replace('_', ' ')} •{' '}
                        <strong>{s.is_available ? 'Open' : 'Booked'}</strong>
                      </span>
                      {s.is_available && (
                        <button
                          type="button"
                          onClick={() => removeSlot(s.id)}
                          aria-label="Remove slot"
                          className="text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Tab 5: Doctor Profile Management */}
        {tab === 'profile' && (
          <form
            onSubmit={saveDoctorProfile}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4 max-w-2xl"
          >
            <h2 className="text-lg font-semibold">Doctor Profile & Practice Details</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium mb-1">City</label>
                <input
                  value={cityEdit}
                  onChange={(e) => setCityEdit(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Consultation Fee (INR)</label>
                <input
                  type="number"
                  min={0}
                  value={feeEdit}
                  onChange={(e) => setFeeEdit(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Clinic Address</label>
              <input
                value={clinicEdit}
                onChange={(e) => setClinicEdit(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Professional Bio</label>
              <textarea
                rows={4}
                value={bioEdit}
                onChange={(e) => setBioEdit(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 text-xs"
              />
            </div>
            <button
              type="submit"
              className="rounded-xl bg-brand-600 text-white px-5 py-2 text-xs font-semibold"
            >
              Save Doctor Profile
            </button>
          </form>
        )}

        {/* Patient-Consented Summaries ONLY */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex items-center gap-2">
            <FileCheck className="w-5 h-5 text-tealcare-600" />
            <h2 className="text-lg font-semibold">Patient-Consented Summaries & Wellness Logs</h2>
          </div>
          <p className="text-xs text-slate-500">
            Only records explicitly approved by your assigned patients appear here.
          </p>
          {consentedSummaries.length === 0 &&
          consentedMoods.length === 0 &&
          sharedMedicalRecords.length === 0 ? (
            <p className="text-sm text-slate-500">No patient-authorized summaries shared yet.</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {consentedSummaries.map((s) => (
                <div
                  key={s.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 text-sm space-y-2"
                >
                  <p className="font-semibold">{s.patient?.full_name || 'Consented Patient'}</p>
                  <p className="text-slate-600 dark:text-slate-300">{s.concerns_summary}</p>
                </div>
              ))}
              {consentedMoods.map((cm) => (
                <div
                  key={cm.patientId}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 text-xs space-y-1"
                >
                  <p className="font-semibold">Consented 7-Day Mood Log</p>
                  {cm.moods.map((m, idx) => (
                    <p key={idx}>
                      {m.entry_date}: {m.mood_label} (Mood {m.mood_score}/10, Stress{' '}
                      {m.stress_level}/10)
                    </p>
                  ))}
                </div>
              ))}
              {sharedMedicalRecords.map((mr) => (
                <div
                  key={mr.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 text-xs space-y-1"
                >
                  <p className="font-semibold">
                    {mr.patient?.full_name || 'Patient'} — {mr.title}
                  </p>
                  <p className="text-slate-600 dark:text-slate-300">{mr.summary}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </RoleGuard>
  );
}
