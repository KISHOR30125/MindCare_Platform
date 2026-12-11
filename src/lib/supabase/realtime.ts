'use client';

import { useEffect } from 'react';
import { createSupabaseBrowserClient } from '@/lib/supabase/clients';

/**
 * Subscribes to live Supabase Realtime postgres_changes on appointments & notifications
 * for the authenticated user session (enforcing RLS via user JWT).
 */
export function useRealtimeDashboardRefresh(
  userId: string | undefined,
  onUpdate: (table: 'appointments' | 'notifications') => void
) {
  useEffect(() => {
    if (!userId) return;
    let active = true;
    let cleanup: (() => void) | null = null;

    async function connect() {
      const client = createSupabaseBrowserClient();
      if (!client) return;

      const res = await fetch('/api/auth/realtime-token', { cache: 'no-store' }).catch(() => null);
      if (!res || !res.ok) return;
      const data = await res.json().catch(() => null);
      if (!active || !data?.token) return;

      client.realtime.setAuth(data.token);

      const channel = client
        .channel(`mindcare-live-${userId}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'appointments' },
          () => {
            if (active) onUpdate('appointments');
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` },
          () => {
            if (active) onUpdate('notifications');
          }
        )
        .subscribe();

      cleanup = () => {
        client.removeChannel(channel).catch(() => {});
      };
    }

    connect();
    return () => {
      active = false;
      if (cleanup) cleanup();
    };
  }, [userId, onUpdate]);
}
