'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Brain, CheckCircle2, Sparkles } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { RoleGuard } from '@/components/RoleGuard';

interface CbtExercise {
  id: string;
  module_slug: string;
  situation: string;
  emotion: string;
  automatic_thought: string;
  balanced_reframe: string | null;
  ai_explanation: string | null;
  created_at: string;
}

const CBT_MODULES = [
  {
    slug: 'thought-reframing',
    title: 'Thought Reframing (Cognitive Restructuring)',
    desc: 'Identify an automatic stressful thought and examine balanced evidence.',
  },
  {
    slug: 'catastrophizing-check',
    title: 'De-Catastrophizing Perspective Check',
    desc: 'Separate worst-case fears from realistic, manageable outcomes.',
  },
  {
    slug: 'self-compassion',
    title: 'Self-Compassion Reframe',
    desc: 'Replace harsh self-criticism with the supportive tone you would offer a friend.',
  },
];

export default function CbtLearningCompanionPage() {
  const { user, language, pushToast } = useApp();
  const [moduleSlug, setModuleSlug] = useState(CBT_MODULES[0].slug);
  const [situation, setSituation] = useState('');
  const [emotion, setEmotion] = useState('');
  const [thought, setThought] = useState('');
  const [balancedReframe, setBalancedReframe] = useState('');
  const [reframeGuide, setReframeGuide] = useState<string | null>(null);
  const [exercises, setExercises] = useState<CbtExercise[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadProgress = useCallback(async () => {
    if (!user) return;
    const res = await fetch('/api/cbt');
    if (res.ok) {
      const d = await res.json();
      setExercises(d.exercises || []);
    }
  }, [user]);

  useEffect(() => {
    loadProgress();
  }, [loadProgress]);

  async function handleReflect(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          module: 'cbt',
          language,
          message: `Module: ${moduleSlug}\nSituation: ${situation}\nEmotion: ${emotion}\nAutomatic Thought: ${thought}\nHelp me practice an educational thought-reframing exercise.`,
        }),
      });
      const d = await res.json();
      setReframeGuide(d.reply || d.error || 'Could not generate exercise.');
    } finally {
      setLoading(false);
    }
  }

  async function saveExerciseProgress() {
    if (!user) {
      pushToast('info', 'Sign in as a patient to save CBT progress.');
      return;
    }
    if (!situation.trim() || !emotion.trim() || !thought.trim()) {
      pushToast('error', 'Fill in situation, emotion, and automatic thought first.');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/cbt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          moduleSlug,
          situation,
          emotion,
          automaticThought: thought,
          balancedReframe: balancedReframe || undefined,
          aiExplanation: reframeGuide || undefined,
        }),
      });
      if (res.ok) {
        pushToast('success', 'CBT exercise progress saved.');
        setSituation('');
        setEmotion('');
        setThought('');
        setBalancedReframe('');
        loadProgress();
      } else {
        const d = await res.json();
        pushToast('error', d.error || 'Could not save progress.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <RoleGuard allowedRoles={['patient']} allowUnauthenticated>
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 space-y-6">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold flex items-center gap-2">
            <Brain className="w-7 h-7 text-lavender-600" /> AI CBT Learning Companion
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Interactive educational CBT modules with saved progress. This is a self-guided learning tool, not a replacement for professional psychotherapy.
          </p>
        </div>

        {/* CBT Modules & Progress */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {CBT_MODULES.map((m) => {
            const count = exercises.filter((e) => e.module_slug === m.slug).length;
            return (
              <button
                key={m.slug}
                type="button"
                onClick={() => setModuleSlug(m.slug)}
                className={`rounded-2xl border p-4 text-left space-y-1.5 transition ${
                  moduleSlug === m.slug
                    ? 'border-lavender-600 bg-lavender-50/70 dark:bg-lavender-950/30'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-lavender-700 dark:text-lavender-300">
                    Module
                  </span>
                  <span className="text-[11px] font-semibold text-tealcare-600">
                    {count} completed
                  </span>
                </div>
                <h2 className="text-sm font-bold">{m.title}</h2>
                <p className="text-xs text-slate-500">{m.desc}</p>
              </button>
            );
          })}
        </div>

        <form
          onSubmit={handleReflect}
          className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
        >
          <div>
            <label className="block text-xs font-medium mb-1">1. Situation (What happened?)</label>
            <input
              required
              value={situation}
              onChange={(e) => setSituation(e.target.value)}
              placeholder="e.g., Received critical feedback on a presentation"
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">2. Emotion & Intensity</label>
            <input
              required
              value={emotion}
              onChange={(e) => setEmotion(e.target.value)}
              placeholder="e.g., Anxious (7/10)"
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">3. Automatic Thought</label>
            <textarea
              required
              rows={3}
              value={thought}
              onChange={(e) => setThought(e.target.value)}
              placeholder="e.g., I always mess things up"
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">
              4. Your Balanced Reframe (Optional — fill after reviewing AI guide)
            </label>
            <textarea
              rows={2}
              value={balancedReframe}
              onChange={(e) => setBalancedReframe(e.target.value)}
              placeholder="e.g., One critical comment does not erase my strengths; I can improve one piece at a time."
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-xl bg-lavender-600 hover:bg-lavender-700 text-white px-5 py-2.5 text-sm font-semibold"
            >
              <Sparkles className="w-4 h-4" />
              {loading ? 'Working...' : 'Get AI Guided Explanation'}
            </button>
            <button
              type="button"
              onClick={saveExerciseProgress}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-tealcare-600 hover:bg-tealcare-700 text-white px-5 py-2.5 text-sm font-semibold"
            >
              <CheckCircle2 className="w-4 h-4" />
              {saving ? 'Saving...' : 'Save Exercise Progress'}
            </button>
          </div>
        </form>

        {reframeGuide && (
          <div className="rounded-2xl border border-lavender-200 dark:border-lavender-800 bg-lavender-50/60 dark:bg-lavender-950/30 p-6 text-sm whitespace-pre-line">
            {reframeGuide}
          </div>
        )}

        {exercises.length > 0 && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3">
            <h2 className="text-lg font-bold">Saved CBT Progress ({exercises.length})</h2>
            <div className="space-y-3">
              {exercises.map((ex) => (
                <div key={ex.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 text-xs space-y-1">
                  <div className="flex justify-between">
                    <span className="font-semibold uppercase text-lavender-600">{ex.module_slug}</span>
                    <span className="text-slate-400">{new Date(ex.created_at).toLocaleDateString()}</span>
                  </div>
                  <p><strong>Situation:</strong> {ex.situation}</p>
                  <p><strong>Thought:</strong> {ex.automatic_thought}</p>
                  {ex.balanced_reframe && <p className="text-tealcare-700 dark:text-tealcare-300"><strong>Reframe:</strong> {ex.balanced_reframe}</p>}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </RoleGuard>
  );
}
