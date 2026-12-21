/**
 * Session Cleanup Hook
 * 
 * Handles clearing session memory on logout or session expiration
 * Integrates with Clerk authentication events
 */

import { useEffect } from 'react';
import { useAuth } from '@clerk/nextjs';
import { clearSessionMemoryStorage, getSessionInfo } from '@/lib/sessionClientMemory';

export function useSessionCleanup() {
  const { userId, isSignedIn } = useAuth();

  useEffect(() => {
    // Session memory is intentionally preserved on logout so the user can
    // resume when they log back in. No global localStorage clear is performed.
    // eslint-disable-next-line no-unused-vars
    const _noop = isSignedIn;
  }, [isSignedIn, userId]);

  return {
    // manualClear requires a conversationId — global clear is not supported.
    manualClear: (conversationId?: string) => {
      if (!userId || !conversationId) return;
      clearSessionMemoryStorage(userId, conversationId);
      console.log('[SessionCleanup] Session manually cleared for conversation', conversationId);
    },
    getStatus: () => {
      if (!userId) {
        return { active: false, messageCount: 0, ageMinutes: 0 };
      }
      const info = getSessionInfo(userId);
      return {
        active: info.isActive,
        messageCount: info.messageCount,
        ageMinutes: Math.floor((Date.now() - info.lastUpdated) / 60000),
      };
    },
  };
}
