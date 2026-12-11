'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  Bell,
  BookOpen,
  Bot,
  Brain,
  Calendar,
  Compass,
  Heart,
  MapPin,
  PhoneCall,
  Plus,
  Settings,
  Shield,
  Sparkles,
  Stethoscope,
  Trash2,
  User,
  Users,
  Wind,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useApp } from '@/context/AppContext';
import { SetupNotice } from '@/components/SetupNotice';
import { RoleGuard } from '@/components/RoleGuard';
import { useRealtimeDashboardRefresh } from '@/lib/supabase/realtime';

interface AppointmentRow {
  id: string;
  booking_code: string;
  doctor_id: string;
  consultation_type: string;
  status: string;
  reason: string | null;
  doctor_response_note?: string | null;
  slot?: { slot_start: string; timezone: string } | null;
  doctor?: { id: string; display_name: string; specialty: string; city: string } | null;
}

interface RescheduleSlot {
  id: string;
  slot_start: string;
  consultation_type: string;
}

interface MoodRow {
  id: string;
  entry_date: string;
  mood_label: string;
  mood_score: number;
  stress_level: number;
  sleep_hours: number | null;
}

interface TrustedContact {
  id: string;
  name: string;
  relationship: string;
  phone: string;
}

function StatusBadge({ status }: { status: string }) {
  const s = status.toLowerCase();
  const style =
    s === 'accepted' || s === 'confirmed'
      ? 'bg-tealcare-100 text-tealcare-800 dark:bg-tealcare-950/70 dark:text-tealcare-300'
      : s === 'pending'
      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
      : s === 'rejected' || s === 'cancelled'
      ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
      : 'bg-brand-100 text-brand-800 dark:bg-brand-950/60 dark:text-brand-300';
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase ${style}`}>
      {status}
    </span>
  );
}

export default function PatientDashboardPage() {
  const { user, pushToast, supabaseConfigured } = useApp();
  const [appointments, setAppointments] = useState<AppointmentRow[]>([]);
  const [moods, setMoods] = useState<MoodRow[]>([]);
  const [contacts, setContacts] = useState<TrustedContact[]>([]);
  const [savedDoctors, setSavedDoctors] = useState<
    { id: string; doctor?: { id: string; display_name: string; specialty: string } }[]
  >([]);
  const [savedHospitals, setSavedHospitals] = useState<
    { id: string; external_name: string; external_address: string | null }[]
  >([]);
  const [tasksCount, setTasksCount] = useState({ total: 0, done: 0 });
  const [journalsCount, setJournalsCount] = useState(0);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [doctorNotes, setDoctorNotes] = useState<
    { id: string; consultation_notes: string; follow_up_recommendations: string | null; doctor?: { display_name: string } }[]
  >([]);

  const [newContactName, setNewContactName] = useState('');
  const [newContactRel, setNewContactRel] = useState('');
  const [newContactPhone, setNewContactPhone] = useState('');
  const [rescheduleApptId, setRescheduleApptId] = useState<string | null>(null);
  const [rescheduleSlots, setRescheduleSlots] = useState<RescheduleSlot[]>([]);
  const [selectedNewSlotId, setSelectedNewSlotId] = useState('');
  const [medicalRecords, setMedicalRecords] = useState<
    { id: string; title: string; record_type: string; summary: string; shared_with_doctor: boolean; created_at: string }[]
  >([]);
  const [recTitle, setRecTitle] = useState('');
  const [recSummary, setRecSummary] = useState('');
  const [recShare, setRecShare] = useState(false);

  const loadDashboard = useCallback(async () => {
    if (!user || user.role !== 'patient') return;
    const [apptsRes, moodsRes, contactsRes, plannerRes, journalRes, notifRes, notesRes, medRes] =
      await Promise.all([
        fetch('/api/appointments'),
        fetch('/api/moods'),
        fetch('/api/trusted-contacts'),
        fetch('/api/planner'),
        fetch('/api/journal'),
        fetch('/api/notifications'),
        fetch('/api/doctor-patient-data'),
        fetch('/api/medical-records'),
      ]);

    if (apptsRes.ok) {
      const d = await apptsRes.json();
      setAppointments(d.appointments || []);
    }
    if (moodsRes.ok) {
      const d = await moodsRes.json();
      setMoods(d.entries || []);
    }
    if (contactsRes.ok) {
      const d = await contactsRes.json();
      setContacts(d.contacts || []);
      setSavedDoctors(d.savedDoctors || []);
      setSavedHospitals(d.savedHospitals || []);
    }
    if (plannerRes.ok) {
      const d = await plannerRes.json();
      const tasks = d.tasks || [];
      setTasksCount({
        total: tasks.length,
        done: tasks.filter((t: { is_completed: boolean }) => t.is_completed).length,
      });
    }
    if (journalRes.ok) {
      const d = await journalRes.json();
      setJournalsCount((d.entries || []).length);
    }
    if (notifRes.ok) {
      const d = await notifRes.json();
      setUnreadNotifications(
        (d.notifications || []).filter((n: { is_read: boolean }) => !n.is_read).length
      );
    }
    if (notesRes.ok) {
      const d = await notesRes.json();
      setDoctorNotes(d.doctorNotes || []);
    }
    if (medRes.ok) {
      const d = await medRes.json();
      setMedicalRecords(d.records || []);
    }
  }, [user]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  // Real-time refresh when doctor accepts/rejects appointments or notifications arrive
  const handleRealtime = useCallback(() => {
    loadDashboard();
  }, [loadDashboard]);
  useRealtimeDashboardRefresh(user?.role === 'patient' ? user.id : undefined, handleRealtime);

  async function cancelAppointment(id: string) {
    if (!confirm('Cancel this appointment? The slot will be released.')) return;
    const res = await fetch(`/api/appointments/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'cancel', reason: 'Cancelled by patient' }),
    });
    if (res.ok) {
      pushToast('success', 'Appointment cancelled.');
      loadDashboard();
    } else {
      const d = await res.json();
      pushToast('error', d.error || 'Could not cancel');
    }
  }

  async function openReschedule(appt: AppointmentRow) {
    const docId = appt.doctor?.id || appt.doctor_id;
    setRescheduleApptId(appt.id);
    setSelectedNewSlotId('');
    const res = await fetch(`/api/doctors/${docId}`);
    if (res.ok) {
      const d = await res.json();
      setRescheduleSlots(d.slots || []);
    } else {
      setRescheduleSlots([]);
    }
  }

  async function confirmReschedule(e: React.FormEvent) {
    e.preventDefault();
    if (!rescheduleApptId || !selectedNewSlotId) return;
    const res = await fetch(`/api/appointments/${rescheduleApptId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reschedule', newSlotId: selectedNewSlotId }),
    });
    const d = await res.json();
    if (res.ok) {
      pushToast('success', `Rescheduled! New booking code: ${d.appointment?.booking_code || ''}`);
      setRescheduleApptId(null);
      setRescheduleSlots([]);
      loadDashboard();
    } else {
      pushToast('error', d.error || 'Could not reschedule appointment.');
    }
  }

  async function addContact(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/trusted-contacts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'contact',
        name: newContactName,
        relationship: newContactRel,
        phone: newContactPhone,
      }),
    });
    if (res.ok) {
      setNewContactName('');
      setNewContactRel('');
      setNewContactPhone('');
      pushToast('success', 'Trusted contact saved.');
      loadDashboard();
    } else {
      pushToast('error', 'Failed to save contact.');
    }
  }

  async function deleteContact(id: string) {
    await fetch(`/api/trusted-contacts?kind=contact&id=${id}`, { method: 'DELETE' });
    loadDashboard();
  }

  async function addMedicalRecord(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/medical-records', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: recTitle,
        summary: recSummary,
        sharedWithDoctor: recShare,
      }),
    });
    if (res.ok) {
      setRecTitle('');
      setRecSummary('');
      setRecShare(false);
      pushToast('success', 'Medical record saved.');
      loadDashboard();
    } else pushToast('error', 'Failed to save record.');
  }

  async function toggleRecordShare(id: string, sharedWithDoctor: boolean) {
    await fetch('/api/medical-records', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, sharedWithDoctor }),
    });
    loadDashboard();
  }

  if (!supabaseConfigured) {
    return (
      <div className="max-w-4xl mx-auto p-6">
        <SetupNotice
          title="Supabase Setup Required for Patient Dashboard"
          message="Configure NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in .env.local to use authenticated dashboards."
        />
      </div>
    );
  }

  const chartData = [...moods]
    .slice(0, 14)
    .reverse()
    .map((m) => ({
      date: m.entry_date.slice(5),
      mood: m.mood_score,
      stress: m.stress_level,
    }));

  const upcoming = appointments.filter((a) =>
    ['pending', 'accepted', 'confirmed', 'rescheduled'].includes(a.status)
  );
  const previous = appointments.filter((a) =>
    ['completed', 'rejected', 'cancelled'].includes(a.status)
  );

  const patientNavLinks = [
    { href: '/profile', label: 'Patient Profile', icon: User },
    { href: '/doctors', label: 'Doctor Directory', icon: Stethoscope },
    { href: '/appointments/book', label: 'Book Appointment', icon: Calendar },
    { href: '/ai-wellness/chatbot', label: 'AI Wellness Chatbot', icon: Bot },
    { href: '/wellness/mood', label: 'Mood Tracker', icon: Activity },
    { href: '/wellness/journal', label: 'Private Journal', icon: BookOpen },
    { href: '/ai-wellness/wellness-twin', label: 'AI Wellness Twin', icon: Sparkles },
    { href: '/ai-wellness/cbt', label: 'CBT Companion', icon: Brain },
    { href: '/hospitals', label: 'Hospital Finder Map', icon: MapPin },
    { href: '/wellness/planner', label: 'Wellness Planner', icon: Compass },
    { href: '/wellness/relaxation', label: 'Relaxation Room', icon: Wind },
    { href: '/community', label: 'Community Support', icon: Users },
    { href: '/helplines', label: 'Helpline Directory', icon: PhoneCall },
    { href: '/notifications', label: `Notifications (${unreadNotifications})`, icon: Bell },
    { href: '/settings/privacy', label: 'Account & Privacy', icon: Settings },
  ];

  return (
    <RoleGuard allowedRoles={['patient']}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-8">
        {/* Welcome header */}
        <div className="rounded-3xl bg-gradient-to-r from-brand-700 via-tealcare-700 to-lavender-700 text-white p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-soft">
          <div className="space-y-1">
            <p className="text-xs uppercase tracking-wider text-white/80 font-semibold">
              Dedicated Patient Wellness Dashboard
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold">Welcome back, {user?.fullName}</h1>
            <p className="text-sm text-white/85">
              Private appointments, mood analytics, personal journal, and AI wellness tools.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              href="/appointments/book"
              className="rounded-xl bg-white text-brand-700 px-4 py-2 text-xs font-bold"
            >
              + Book Doctor
            </Link>
            <Link
              href="/wellness/mood"
              className="rounded-xl bg-white/15 hover:bg-white/25 text-white px-4 py-2 text-xs font-semibold"
            >
              Log Mood
            </Link>
            <Link
              href="/settings/privacy"
              className="rounded-xl bg-white/15 hover:bg-white/25 text-white px-4 py-2 text-xs font-semibold inline-flex items-center gap-1"
            >
              <Shield className="w-3.5 h-3.5" /> Privacy & Consent
            </Link>
          </div>
        </div>

        {/* Dedicated Patient Navigation Menu */}
        <nav
          aria-label="Patient workspace navigation"
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
        >
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
            Patient Navigation Menu
          </p>
          <div className="flex flex-wrap gap-2">
            {patientNavLinks.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-brand-400 hover:bg-brand-50/50 dark:hover:bg-slate-800 px-3 py-1.5 text-xs font-medium transition"
                >
                  <Icon className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
                  {item.label}
                </Link>
              );
            })}
          </div>
        </nav>

        {/* Quick Stats */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <Link
            href="/appointments/book"
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1 hover:border-brand-400"
          >
            <div className="flex items-center justify-between text-slate-500 text-xs">
              <span>Active / Upcoming</span>
              <Calendar className="w-4 h-4 text-brand-600" />
            </div>
            <p className="text-2xl font-bold">{upcoming.length}</p>
          </Link>
          <Link
            href="/wellness/mood"
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1 hover:border-tealcare-400"
          >
            <div className="flex items-center justify-between text-slate-500 text-xs">
              <span>Mood Check-ins</span>
              <Activity className="w-4 h-4 text-tealcare-600" />
            </div>
            <p className="text-2xl font-bold">{moods.length}</p>
          </Link>
          <Link
            href="/wellness/planner"
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1 hover:border-lavender-400"
          >
            <div className="flex items-center justify-between text-slate-500 text-xs">
              <span>Wellness Tasks</span>
              <Sparkles className="w-4 h-4 text-lavender-600" />
            </div>
            <p className="text-2xl font-bold">
              {tasksCount.done}/{tasksCount.total}
            </p>
          </Link>
          <Link
            href="/notifications"
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1 hover:border-amber-400"
          >
            <div className="flex items-center justify-between text-slate-500 text-xs">
              <span>Unread Alerts</span>
              <Bell className="w-4 h-4 text-amber-500" />
            </div>
            <p className="text-2xl font-bold">{unreadNotifications}</p>
          </Link>
        </div>

        {/* Main Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            {/* Mood Trend */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-semibold">Mood & Stress Trend</h2>
                  <p className="text-xs text-slate-500">Self-reported scores (1–10 scale)</p>
                </div>
                <Link
                  href="/wellness/mood"
                  className="text-xs font-semibold text-brand-600 hover:underline"
                >
                  Open Mood Tracker →
                </Link>
              </div>
              {chartData.length === 0 ? (
                <p className="text-sm text-slate-500 py-8 text-center">
                  No mood entries yet. Log your first mood check-in to visualize trends.
                </p>
              ) : (
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="date" fontSize={11} />
                      <YAxis domain={[1, 10]} fontSize={11} />
                      <Tooltip />
                      <Line
                        type="monotone"
                        dataKey="mood"
                        stroke="#24afa6"
                        strokeWidth={2.5}
                        name="Mood"
                      />
                      <Line
                        type="monotone"
                        dataKey="stress"
                        stroke="#8b74f1"
                        strokeWidth={2}
                        name="Stress"
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* Upcoming & History Appointments */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold">Your Appointments & Status</h2>
                <Link href="/doctors" className="text-xs font-semibold text-brand-600 hover:underline">
                  Find Doctors →
                </Link>
              </div>
              {appointments.length === 0 ? (
                <p className="text-sm text-slate-500">No appointments scheduled yet.</p>
              ) : (
                <div className="space-y-3">
                  {[...upcoming, ...previous].map((a) => (
                    <div
                      key={a.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-brand-600">
                            {a.booking_code}
                          </span>
                          <StatusBadge status={a.status} />
                        </div>
                        <p className="text-sm font-semibold">
                          {a.doctor?.display_name || 'Verified Doctor'} ({a.doctor?.specialty})
                        </p>
                        <p className="text-xs text-slate-500">
                          {a.slot?.slot_start ? new Date(a.slot.slot_start).toLocaleString() : ''} •{' '}
                          {a.consultation_type.replace('_', ' ')}
                        </p>
                        {a.doctor_response_note && (
                          <p className="text-xs text-slate-600 dark:text-slate-300">
                            Doctor Note: {a.doctor_response_note}
                          </p>
                        )}
                      </div>
                      {['pending', 'accepted', 'confirmed'].includes(a.status) && (
                        <div className="flex gap-2 self-start sm:self-center">
                          <button
                            type="button"
                            onClick={() => openReschedule(a)}
                            className="rounded-lg border border-brand-200 text-brand-700 hover:bg-brand-50 px-3 py-1.5 text-xs font-semibold"
                          >
                            Reschedule
                          </button>
                          <button
                            type="button"
                            onClick={() => cancelAppointment(a.id)}
                            className="rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 px-3 py-1.5 text-xs font-semibold"
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {rescheduleApptId && (
                <form
                  onSubmit={confirmReschedule}
                  className="rounded-xl border border-brand-200 bg-brand-50/40 dark:bg-slate-950 p-4 space-y-3"
                >
                  <p className="text-xs font-semibold">Select a new available slot to reschedule:</p>
                  {rescheduleSlots.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No alternative open slots available for this doctor right now.
                    </p>
                  ) : (
                    <select
                      required
                      value={selectedNewSlotId}
                      onChange={(e) => setSelectedNewSlotId(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
                    >
                      <option value="">-- Choose available slot --</option>
                      {rescheduleSlots.map((s) => (
                        <option key={s.id} value={s.id}>
                          {new Date(s.slot_start).toLocaleString()} ({s.consultation_type.replace('_', ' ')})
                        </option>
                      ))}
                    </select>
                  )}
                  <div className="flex gap-2">
                    {rescheduleSlots.length > 0 && (
                      <button
                        type="submit"
                        className="rounded-lg bg-brand-600 text-white px-3 py-1.5 text-xs font-semibold"
                      >
                        Confirm Reschedule
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setRescheduleApptId(null)}
                      className="rounded-lg border px-3 py-1.5 text-xs"
                    >
                      Close
                    </button>
                  </div>
                </form>
              )}
            </div>

            {doctorNotes.length > 0 && (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3">
                <h2 className="text-lg font-semibold">Doctor Consultation Follow-ups</h2>
                {doctorNotes.map((n) => (
                  <div
                    key={n.id}
                    className="rounded-xl bg-slate-50 dark:bg-slate-950 p-4 text-sm space-y-1"
                  >
                    <p className="font-semibold text-tealcare-700 dark:text-tealcare-400">
                      {n.doctor?.display_name || 'Doctor'}
                    </p>
                    <p>{n.consultation_notes}</p>
                    {n.follow_up_recommendations && (
                      <p className="text-xs text-slate-500">
                        Follow-up: {n.follow_up_recommendations}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Authorized Medical Records */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
              <h2 className="text-lg font-semibold">Medical Records & Consent Sharing</h2>
              <form onSubmit={addMedicalRecord} className="space-y-2 border-b border-slate-100 dark:border-slate-800 pb-4">
                <input
                  required
                  value={recTitle}
                  onChange={(e) => setRecTitle(e.target.value)}
                  placeholder="Record title (e.g., Sleep Assessment Summary)"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
                <textarea
                  required
                  rows={2}
                  value={recSummary}
                  onChange={(e) => setRecSummary(e.target.value)}
                  placeholder="Summary or notes..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={recShare}
                      onChange={(e) => setRecShare(e.target.checked)}
                    />
                    Authorize sharing with my appointed doctors
                  </label>
                  <button
                    type="submit"
                    className="rounded-xl bg-brand-600 text-white px-4 py-1.5 text-xs font-semibold"
                  >
                    Save Record
                  </button>
                </div>
              </form>
              {medicalRecords.length === 0 ? (
                <p className="text-xs text-slate-500">No medical records saved yet.</p>
              ) : (
                <div className="space-y-2">
                  {medicalRecords.map((rec) => (
                    <div
                      key={rec.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 text-xs flex items-start justify-between gap-3"
                    >
                      <div>
                        <p className="font-semibold">{rec.title}</p>
                        <p className="text-slate-600 dark:text-slate-300">{rec.summary}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleRecordShare(rec.id, !rec.shared_with_doctor)}
                        className={`rounded-lg px-2.5 py-1 font-semibold shrink-0 ${
                          rec.shared_with_doctor
                            ? 'bg-tealcare-50 text-tealcare-700'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {rec.shared_with_doctor ? 'Shared' : 'Private'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right Sidebar */}
          <div className="space-y-6">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
              <h2 className="text-base font-semibold">Wellness & AI Shortcuts</h2>
              <div className="grid grid-cols-1 gap-2 text-sm">
                <Link
                  href="/ai-wellness/wellness-twin"
                  className="rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                >
                  <Sparkles className="w-4 h-4 text-lavender-600" /> Personal AI Wellness Twin
                </Link>
                <Link
                  href="/ai-wellness/consultation-prep"
                  className="rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                >
                  <Stethoscope className="w-4 h-4 text-brand-600" /> Consultation Prep Assistant
                </Link>
                <Link
                  href="/wellness/journal"
                  className="rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between"
                >
                  <span className="inline-flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-tealcare-600" /> Private Journal
                  </span>
                  <span className="text-xs text-slate-400">{journalsCount}</span>
                </Link>
                <Link
                  href="/helplines"
                  className="rounded-xl border border-rose-200 dark:border-rose-900 px-3 py-2.5 bg-rose-50/50 dark:bg-rose-950/20 flex items-center gap-2 text-rose-700 dark:text-rose-300 font-medium"
                >
                  <PhoneCall className="w-4 h-4" /> Helpline Directory
                </Link>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
              <h2 className="text-base font-semibold flex items-center gap-1.5">
                <Heart className="w-4 h-4 text-rose-500" /> Trusted Emergency Contacts
              </h2>
              <div className="space-y-2">
                {contacts.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between rounded-xl bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
                  >
                    <div>
                      <p className="font-semibold">{c.name}</p>
                      <p className="text-slate-500">
                        {c.relationship} • {c.phone}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => deleteContact(c.id)}
                      aria-label="Remove contact"
                      className="text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
              <form
                onSubmit={addContact}
                className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800"
              >
                <input
                  required
                  value={newContactName}
                  onChange={(e) => setNewContactName(e.target.value)}
                  placeholder="Contact Name"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    required
                    value={newContactRel}
                    onChange={(e) => setNewContactRel(e.target.value)}
                    placeholder="Relationship"
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                  />
                  <input
                    required
                    value={newContactPhone}
                    onChange={(e) => setNewContactPhone(e.target.value)}
                    placeholder="Phone"
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full rounded-lg bg-slate-900 dark:bg-slate-800 text-white py-1.5 text-xs font-semibold inline-flex items-center justify-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Trusted Contact
                </button>
              </form>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 text-xs">
              <h2 className="text-base font-semibold">Saved Doctors & Hospitals</h2>
              <p className="text-slate-500">
                Saved Doctors: <strong>{savedDoctors.length}</strong> • Saved Hospitals:{' '}
                <strong>{savedHospitals.length}</strong>
              </p>
              {savedDoctors.slice(0, 3).map((sd) => (
                <Link
                  key={sd.id}
                  href={`/doctors/${sd.doctor?.id}`}
                  className="block rounded-lg bg-slate-50 dark:bg-slate-950 p-2 hover:underline"
                >
                  {sd.doctor?.display_name} — {sd.doctor?.specialty}
                </Link>
              ))}
              {savedHospitals.slice(0, 3).map((sh) => (
                <div key={sh.id} className="rounded-lg bg-slate-50 dark:bg-slate-950 p-2">
                  <p className="font-semibold">{sh.external_name}</p>
                  {sh.external_address && <p className="text-slate-500">{sh.external_address}</p>}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </RoleGuard>
  );
}
