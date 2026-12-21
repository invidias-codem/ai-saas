"use client";

import { useEffect } from 'react';
import { useLocale } from 'next-intl';

import { useGuestChatStore } from '@/lib/store/guest-chat-store';

const SYNC_COOKIE = 'pending_guest_sync';

function clearSyncCookie() {
  document.cookie = `${SYNC_COOKIE}=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}

export function GuestSyncRouter() {
  const locale = useLocale();

  useEffect(() => {
    let cancelled = false;

    const openWeaver = () => {
      clearSyncCookie();
      // Re-read the cookie after sync, even when already on the Genesis URL.
      window.location.replace(`/${locale}/weaver/genesis`);
    };

    const syncGuestData = async () => {
      const { messages, guestSessionId } = useGuestChatStore.getState();

      // Cookie set but store empty (e.g. cleared storage) — nothing to do.
      if (!guestSessionId || messages.length === 0) {
        openWeaver();
        return;
      }

      try {
        const res = await fetch('/api/chat/sync-guest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ messages, guestSessionId }),
        });

        if (!res.ok) throw new Error(`Sync failed: ${res.status}`);

        if (cancelled) return;
        useGuestChatStore.getState().clearSession();
        openWeaver();
      } catch (err) {
        console.error('[GuestSyncRouter] Sync failed:', err);
        if (!cancelled) openWeaver();
      }
    };

    syncGuestData();
    return () => {
      cancelled = true;
    };
  }, [locale]);

  return (
    <div className="flex h-full items-center justify-center">
      <p className="text-sm text-slate-500 dark:text-slate-400">
        Saving your conversation&hellip;
      </p>
    </div>
  );
}
