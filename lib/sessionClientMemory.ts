/**
 * Session Client Memory System
 *
 * Persists conversation history and session state in LocalStorage
 * - Survives browser refresh
 * - Persists through logout/login (until session restart)
 * - Automatic cleanup on session expiration
 * - Supports large conversation history (up to ~5MB)
 * - Keys are scoped by userId + conversationId to prevent cross-account cache restoration
 * - No global localStorage clearing — only the targeted conversation's cache is removed
 *
 * Architecture:
 * - Client-side: LocalStorage for content, Cookie for Session ID
 * - Session-based: TTL tied to last activity
 */

import { safeLocalStorage } from './safeStorage';

export interface SessionMessage {
    text: string;
    role: "user" | "bot";
    timestamp: number; // Unix timestamp
    fileData?: {
        name: string;
        type: string;
        base64Data: string;
    };
}

export interface SessionStorageData {
    messages: SessionMessage[];
    lastUpdated: number;
    sessionId: string;
    userId: string;
    messageCount: number;
    activeConversationId?: string; // ID of the current conversation in Firebase
}

// Storage configuration
const STORAGE_CONFIG = {
    SESSION_MEMORY_PREFIX: 'genie_session_', // Prefix for conversation-scoped storage
    SESSION_ID_COOKIE: 'genie_session_id',      // Key for Cookie (ID only)
    COOKIE_OPTIONS: {
        maxAge: 7 * 24 * 60 * 60, // 7 days
        path: '/',
        sameSite: 'lax' as const,
        secure: process.env.NODE_ENV === 'production',
    },
};

/**
 * Get storage key for a specific conversation, scoped by userId.
 * Including userId in the key prevents one account from reading another's cache.
 */
function getStorageKey(userId: string, conversationId: string): string {
    return `${STORAGE_CONFIG.SESSION_MEMORY_PREFIX}${userId}_${conversationId}`;
}

/**
 * Get session memory from LocalStorage (client-side)
 * Conversation-scoped AND account-scoped: only returns messages for the
 * specified conversation belonging to the specified user.
 * Returns empty array if userId or conversationId is missing, or if the
 * cached data belongs to a different account.
 */
export function getSessionMemoryFromStorage(userId: string, conversationId?: string): SessionMessage[] {
    if (!userId || !conversationId) return []; // No user or conversation = no messages (prevents cross-account bleed)

    try {
        const storageKey = getStorageKey(userId, conversationId);
        const storedValue = safeLocalStorage.getItem(storageKey);

        if (!storedValue) return [];

        const data: SessionStorageData = JSON.parse(storedValue);

        // Validate structure and conversation match
        if (!Array.isArray(data.messages)) return [];
        // Account guard: refuse to restore another account's cache
        if (data.userId !== userId) return [];
        if (data.activeConversationId && data.activeConversationId !== conversationId) return [];

        return data.messages;
    } catch (error) {
        console.warn('[SessionStorage] Failed to parse session memory:', error);
        return [];
    }
}

/**
 * Save session memory to LocalStorage (client-side)
 * Conversation-scoped AND account-scoped: stores messages with conversation ID
 * and userId so the data can only be restored by the same account.
 */
export function saveSessionMemoryToStorage(
    messages: SessionMessage[],
    userId: string,
    sessionId: string,
    conversationId?: string
): void {
    if (!userId || !conversationId) return; // Must have user and conversation ID

    try {
        const data: SessionStorageData = {
            messages,
            lastUpdated: Date.now(),
            sessionId,
            userId,
            messageCount: messages.length,
            activeConversationId: conversationId,
        };

        const storageKey = getStorageKey(userId, conversationId);
        safeLocalStorage.setItem(storageKey, JSON.stringify(data));

        console.log(`[SessionStorage] Saved ${messages.length} messages for conversation ${conversationId.substring(0, 8)}`);
    } catch (error) {
        console.error('[SessionStorage] Failed to save session memory:', error);
    }
}

/**
 * Clear session memory for a specific conversation only.
 * Requires both userId and conversationId — never clears global storage.
 * Preserves Genesis notes, personalization, and unrelated application data.
 */
export function clearSessionMemoryStorage(userId: string, conversationId: string): void {
    if (!userId || !conversationId) return;

    try {
        const storageKey = getStorageKey(userId, conversationId);
        safeLocalStorage.removeItem(storageKey);
        console.log(`[SessionStorage] Cleared session memory for ${conversationId.substring(0, 8)}`);
    } catch (error) {
        console.error('[SessionStorage] Failed to clear session memory:', error);
    }
}

/**
 * Get or create session ID
 * Persists in cookie to track user's browser session across tabs/requests if needed
 */
export function getOrCreateSessionId(): string {
    if (typeof document === 'undefined') return generateSessionId();

    try {
        const sessionIdCookie = document.cookie
            .split('; ')
            .find(row => row.startsWith(STORAGE_CONFIG.SESSION_ID_COOKIE + '='))
            ?.split('=')[1];

        if (sessionIdCookie) {
            return sessionIdCookie;
        }

        // Create new session ID
        const newSessionId = generateSessionId();

        // Store in cookie (keep ID in cookie for potential server tracking)
        const options = STORAGE_CONFIG.COOKIE_OPTIONS;
        const cookieString = `${STORAGE_CONFIG.SESSION_ID_COOKIE}=${newSessionId}; Max-Age=${options.maxAge}; Path=${options.path}; SameSite=${options.sameSite}${options.secure ? '; Secure' : ''}`;

        document.cookie = cookieString;
        console.log('[SessionStorage] Created new session ID');

        return newSessionId;
    } catch (error) {
        console.error('[SessionStorage] Failed to get/create session ID:', error);
        return generateSessionId();
    }
}

/**
 * Generate unique session ID
 */
function generateSessionId(): string {
    // Use crypto.randomUUID() instead of Math.random() (cryptographically insecure)
    const randomPart = typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID().replace(/-/g, '').substring(0, 12)
        : Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join('');
    return `session_${Date.now()}_${randomPart}`;
}

/**
 * Get session info (metadata only)
 * Pass userId and conversationId to get info for a specific conversation.
 * Returns inactive if the cached data belongs to a different account.
 */
export function getSessionInfo(userId: string, conversationId?: string): {
    sessionId: string;
    messageCount: number;
    lastUpdated: number;
    isActive: boolean;
} {
    try {
        if (!userId || !conversationId) {
            return {
                sessionId: getOrCreateSessionId(),
                messageCount: 0,
                lastUpdated: 0,
                isActive: false,
            };
        }

        const storageKey = getStorageKey(userId, conversationId);
        const storedValue = safeLocalStorage.getItem(storageKey);

        if (!storedValue) {
            return {
                sessionId: getOrCreateSessionId(),
                messageCount: 0,
                lastUpdated: 0,
                isActive: false,
            };
        }

        const data: SessionStorageData = JSON.parse(storedValue);

        // Account guard: inactive if data belongs to a different account
        if (data.userId !== userId) {
            return {
                sessionId: data.sessionId,
                messageCount: 0,
                lastUpdated: 0,
                isActive: false,
            };
        }

        return {
            sessionId: data.sessionId,
            messageCount: data.messageCount,
            lastUpdated: data.lastUpdated,
            isActive: true,
        };
    } catch (error) {
        console.error('[SessionStorage] Failed to get session info:', error);
        return {
            sessionId: getOrCreateSessionId(),
            messageCount: 0,
            lastUpdated: 0,
            isActive: false,
        };
    }
}

/**
 * Get memory stats for debugging
 * Pass userId and conversationId to get stats for a specific conversation.
 */
export function getMemoryStats(userId: string, conversationId?: string): {
    totalMessages: number;
    userMessages: number;
    botMessages: number;
    sessionAgeMinutes: number;
    storageSize: string;
} {
    const messages = getSessionMemoryFromStorage(userId, conversationId);
    const info = getSessionInfo(userId, conversationId);

    const userCount = messages.filter(m => m.role === 'user').length;
    const botCount = messages.filter(m => m.role === 'bot').length;

    let storageSize = 'N/A';
    if (conversationId) {
        const value = safeLocalStorage.getItem(getStorageKey(userId, conversationId)) || '';
        const bytes = new Blob([value]).size;
        storageSize = `${(bytes / 1024).toFixed(2)} KB`;
    }

    return {
        totalMessages: messages.length,
        userMessages: userCount,
        botMessages: botCount,
        sessionAgeMinutes: info.lastUpdated ? Math.floor((Date.now() - info.lastUpdated) / 60000) : 0,
        storageSize,
    };
}
