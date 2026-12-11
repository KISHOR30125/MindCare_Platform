'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Bot, MessageSquarePlus, PhoneCall, RefreshCw, Send, ShieldAlert, Volume2 } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { SetupNotice } from '@/components/SetupNotice';

interface ChatMsg {
  role: 'user' | 'model';
  text: string;
}

interface ConversationSummary {
  id: string;
  title: string;
  updated_at: string;
}

const WELCOME_MSG: ChatMsg = {
  role: 'model',
  text: 'Hello! I am the MindCare Wellness Assistant powered by Google Gemini. I can help with grounding exercises, mindfulness, sleep hygiene, and verified helpline navigation. Please remember I am an AI wellness guide—not a licensed doctor or therapist.',
};

const QUICK_PROMPTS = [
  'Guide me through a 2-minute box breathing exercise',
  'Suggest a 5-4-3-2-1 grounding technique for stress',
  'Give me 3 gentle sleep hygiene tips for tonight',
  'Share a calming journaling prompt',
];

export default function AIChatbotPage() {
  const { user, language } = useApp();
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMsg[]>([WELCOME_MSG]);
  const [input, setInput] = useState('');
  const [lastFailedInput, setLastFailedInput] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [missingConfig, setMissingConfig] = useState<string[] | null>(null);
  const [crisisBanner, setCrisisBanner] = useState<string | null>(null);

  const loadConversations = useCallback(async () => {
    if (!user) return;
    const res = await fetch('/api/ai/chat');
    if (res.ok) {
      const d = await res.json();
      setConversations(d.conversations || []);
    }
  }, [user]);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  async function selectConversation(id: string) {
    setConversationId(id);
    const res = await fetch(`/api/ai/chat?conversationId=${id}`);
    if (res.ok) {
      const d = await res.json();
      const loaded: ChatMsg[] = (d.messages || []).map((m: { role: string; content: string }) => ({
        role: m.role === 'user' ? 'user' : 'model',
        text: m.content,
      }));
      setMessages(loaded.length > 0 ? loaded : [WELCOME_MSG]);
    }
  }

  function startNewConversation() {
    setConversationId(null);
    setMessages([WELCOME_MSG]);
    setCrisisBanner(null);
    setLastFailedInput(null);
  }

  function speakText(text: string) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = language === 'kn' ? 'kn-IN' : language === 'hi' ? 'hi-IN' : 'en-IN';
    window.speechSynthesis.speak(utter);
  }

  async function sendMessage(textToSend: string) {
    const trimmed = textToSend.trim();
    if (!trimmed) return;
    setInput('');
    setLastFailedInput(null);
    const nextHistory = [...messages, { role: 'user' as const, text: trimmed }];
    setMessages(nextHistory);
    setLoading(true);

    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          module: 'chatbot',
          language,
          message: trimmed,
          conversationId: conversationId || undefined,
          history: messages.slice(-10),
        }),
      });
      const data = await res.json();

      if (data.crisisCheck?.safetyBanner) {
        setCrisisBanner(data.crisisCheck.safetyBanner);
      }

      if (data.configured === false) {
        setMissingConfig(data.missingEnv || ['GEMINI_API_KEY']);
        setLastFailedInput(trimmed);
        setMessages((prev) => [
          ...prev,
          {
            role: 'model',
            text: `AI Service Notice: ${data.error}`,
          },
        ]);
        return;
      }

      if (!res.ok) {
        setLastFailedInput(trimmed);
        setMessages((prev) => [
          ...prev,
          {
            role: 'model',
            text: `AI service temporarily unavailable: ${data.error || 'Please try again.'}`,
          },
        ]);
        return;
      }

      if (data.conversationId && !conversationId) {
        setConversationId(data.conversationId);
        loadConversations();
      }

      setMessages((prev) => [
        ...prev,
        {
          role: 'model',
          text: data.reply,
        },
      ]);
    } catch {
      setLastFailedInput(trimmed);
      setMessages((prev) => [
        ...prev,
        { role: 'model', text: 'Network error communicating with MindCare AI. Please retry.' },
      ]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold flex items-center gap-2">
            <Bot className="w-7 h-7 text-brand-600" /> AI Mental Wellness Chatbot
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            Powered by Google Gemini (English, ಕನ್ನಡ, हिन्दी). Supportive educational guidance—not a licensed doctor or medical diagnosis.
          </p>
        </div>
        <button
          type="button"
          onClick={startNewConversation}
          className="inline-flex items-center gap-1.5 rounded-xl bg-tealcare-600 hover:bg-tealcare-700 text-white px-4 py-2 text-xs font-semibold self-start"
        >
          <MessageSquarePlus className="w-4 h-4" /> New Conversation
        </button>
      </div>

      {missingConfig && (
        <SetupNotice
          title="Google Gemini API Key Required"
          message="Add GEMINI_API_KEY in .env.local or Vercel Environment Variables to activate live Gemini AI responses."
          missingEnv={missingConfig}
        />
      )}

      {crisisBanner && (
        <div className="rounded-2xl border border-rose-300 bg-rose-50 dark:bg-rose-950/50 p-4 space-y-2 text-rose-900 dark:text-rose-100">
          <div className="flex items-center gap-2 font-bold text-sm">
            <ShieldAlert className="w-5 h-5 text-rose-600" /> Immediate Human Support Recommended
          </div>
          <p className="text-xs sm:text-sm">{crisisBanner}</p>
          <div className="flex flex-wrap gap-2">
            <a
              href="tel:14416"
              className="inline-flex items-center gap-1 rounded-lg bg-rose-600 text-white px-3 py-1.5 text-xs font-semibold"
            >
              <PhoneCall className="w-3.5 h-3.5" /> Call Tele-MANAS 14416
            </a>
            <a
              href="tel:112"
              className="inline-flex items-center gap-1 rounded-lg bg-white text-rose-700 border border-rose-300 px-3 py-1.5 text-xs font-semibold"
            >
              Call 112
            </a>
            <Link href="/emergency" className="text-xs font-semibold underline self-center">
              View All Emergency Resources
            </Link>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Conversation History Sidebar */}
        <aside className="lg:col-span-3 rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 h-fit">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Conversation History
          </p>
          {!user ? (
            <p className="text-xs text-slate-500">
              <Link href="/auth/login" className="text-brand-600 font-semibold underline">
                Sign in
              </Link>{' '}
              to save and resume private conversations across sessions.
            </p>
          ) : conversations.length === 0 ? (
            <p className="text-xs text-slate-500">No saved conversations yet.</p>
          ) : (
            <div className="space-y-1.5 max-h-96 overflow-y-auto">
              {conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => selectConversation(c.id)}
                  className={`w-full text-left rounded-xl px-3 py-2 text-xs truncate transition ${
                    conversationId === c.id
                      ? 'bg-brand-50 text-brand-700 font-semibold dark:bg-brand-950/50 dark:text-brand-300'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {c.title}
                </button>
              ))}
            </div>
          )}
        </aside>

        {/* Main Chat Area */}
        <div className="lg:col-span-9 space-y-3">
          <div className="flex flex-wrap gap-2">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => sendMessage(q)}
                className="rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs hover:border-brand-500 transition"
              >
                {q}
              </button>
            ))}
          </div>

          <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-soft flex flex-col h-[500px]">
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {messages.map((m, idx) => (
                <div
                  key={idx}
                  className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm whitespace-pre-line ${
                      m.role === 'user'
                        ? 'bg-brand-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100'
                    }`}
                  >
                    {m.text}
                    {m.role === 'model' && (
                      <button
                        type="button"
                        onClick={() => speakText(m.text)}
                        aria-label="Listen to response"
                        className="block mt-2 text-[11px] opacity-70 hover:opacity-100 inline-flex items-center gap-1"
                      >
                        <Volume2 className="w-3 h-3" /> Read aloud
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {loading && (
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <span className="inline-block w-2 h-2 rounded-full bg-tealcare-500 animate-ping" />
                  MindCare AI is typing a response...
                </div>
              )}
              {lastFailedInput && !loading && (
                <div>
                  <button
                    type="button"
                    onClick={() => sendMessage(lastFailedInput)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 px-3 py-1.5 text-xs font-semibold"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Retry Last Message
                  </button>
                </div>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage(input);
              }}
              className="border-t border-slate-200 dark:border-slate-800 p-3 flex gap-2"
            >
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Share what's on your mind or ask a wellness question..."
                className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
              <button
                type="submit"
                disabled={loading || !input.trim()}
                className="rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white px-4 py-2.5 text-sm font-semibold inline-flex items-center gap-1.5"
              >
                <Send className="w-4 h-4" /> Send
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
