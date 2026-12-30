// middleware.ts — UPDATED: fix Clerk auth() context propagation for API routes
// Changes from previous: return NextResponse.next() instead of bare return; for API routes
// so Clerk can inject auth headers into downstream route handlers (fixes 500s on all API routes).

import { delegatesToMachineVerifier } from '@/lib/security/machineIngress';
import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server';
import createMiddleware from 'next-intl/middleware';
import { NextResponse } from 'next/server';
import { parseReferralParams, REFERRAL_COOKIE, PLATFORM_COOKIE, COOKIE_MAX_AGE } from '@/lib/referral';

const intlMiddleware = createMiddleware({
    locales: ['en', 'th', 'vi', 'es', 'fr', 'de'],
    defaultLocale: 'en',
    localePrefix: 'always'
});

const isPublicRoute = createRouteMatcher([
    // Homepage is now public (Mineral/Copper), no longer rewritten to expert variants
    '/',
    '/:locale(en|th|vi|es|fr|de)',
    '/:locale(en|th|vi|es|fr|de)/sign-in(.*)',
    '/:locale(en|th|vi|es|fr|de)/sign-up(.*)',
    '/sign-in(.*)',
    '/sign-up(.*)',
    '/privacy',
    '/:locale(en|th|vi|es|fr|de)/privacy',
    '/en/models',
    '/en/linkedin',
    '/en/telegram',
    '/support',
    '/:locale(en|th|vi|es|fr|de)/support',
    // Product Hunt candidate stays separate from the sticky homepage experiment.
    '/launch',
    '/:locale(en|th|vi|es|fr|de)/launch',
    '/downloads',
    '/:locale(en|th|vi|es|fr|de)/downloads',
    '/downloads/windows',
    '/downloads/linux',
    '/downloads/macos',
    '/:locale(en|th|vi|es|fr|de)/downloads/windows',
    '/:locale(en|th|vi|es|fr|de)/downloads/linux',
    '/:locale(en|th|vi|es|fr|de)/downloads/macos',
    '/docs',
    '/:locale(en|th|vi|es|fr|de)/docs',
    '/docs/(.*)',
    '/:locale(en|th|vi|es|fr|de)/docs/(.*)',
    '/expert(.*)',
    '/:locale(en|th|vi|es|fr|de)/expert(.*)',
    '/expert/v(.*)',
    '/:locale(en|th|vi|es|fr|de)/expert/v(.*)',
    '/sovereign(.*)',
    '/:locale(en|th|vi|es|fr|de)/sovereign(.*)',
    '/slack',
    '/:locale(en|th|vi|es|fr|de)/slack',
    '/blog(.*)',
    '/:locale(en|th|vi|es|fr|de)/blog(.*)',
    '/videos(.*)',
    '/explore',
    '/:locale(en|th|vi|es|fr|de)/explore',
    '/explore/(.*)',
    '/:locale(en|th|vi|es|fr|de)/explore/(.*)',
    '/conversation(.*)',
    '/:locale(en|th|vi|es|fr|de)/conversation(.*)',
    '/memory-center(.*)',
    '/:locale(en|th|vi|es|fr|de)/memory-center(.*)',
    '/code(.*)',
    '/api/guest-chat',
    '/api/feedback',
    '/api/integrations/slack/callback',
    '/api/integrations/slack/events',
    '/api/integrations/slack/command',
    '/api/integrations/slack/interactivity',
    '/api/integrations/slack/auth',
    '/api/webhooks/kofi',
    '/api/webhooks/stripe',
    '/api/webhooks/apify', // dedicated header secret is checked by the route
    '/api/support/verify-donation',
    '/api/support',
    '/api/integrations/telegram/webhook',
    '/api/internal/jklaw',
    '/api/internal/route-to-jklaw',
    '/api/referral/capture',
    '/api/cron(.*)',  // ← public so it works right after signup
    '/api/test-mcts',
    '/api/webhooks/vercel-logs',
    '/api/cli/stream',
    '/api/memory/cli',
    '/api/code',
    '/api/conversation(.*)',
    '/api/conversations(.*)',
    '/api/workspaces(.*)',
    '/api/v1/(.*)',  // partner gateway — uses its own bearer auth, not Clerk
    '/api/guest/conversation(.*)',
    '/api/guest/code(.*)',
    '/api/guest/memory(.*)',
    '/api/wasm-probe',
    '/api/jepa/infer',
    '/api/jepa/predict',
    '/api/jepa/reflect',
    '/api/jepa/shadow-probe',
    '/api/analyze-upload',
    '/api/test/mcts-e2e',
]);

const GUEST_COOKIE = 'guest_id';
const GUEST_COOKIE_MAX_AGE = 60 * 60 * 24; // 24 hours

// Generate or read a guest UUID from a secure, httpOnly cookie.
// This runs BEFORE auth() so server components can render guest state
// without layout shifts or hydration mismatches.
async function getOrCreateGuestId(req: Request): Promise<string> {
    const url = new URL(req.url);
    let guestId = url.searchParams.get('guest_id');

    // Prefer existing cookie
    const cookieGuest = req.headers.get('cookie')?.match(/[;\s]guest_id=([^;]+)/)?.[1];
    if (cookieGuest) {
        guestId = decodeURIComponent(cookieGuest);
    }

    // If still missing, generate a new UUID and set the cookie
    if (!guestId) {
        guestId = crypto.randomUUID();
    }

    return guestId;
}

export default clerkMiddleware(async (auth, req) => {
    // Exact opt-ins only. Handlers still verify the original signed bytes.
    if (delegatesToMachineVerifier(req.nextUrl.pathname, req)) return NextResponse.next();

    // The container has no Clerk session. Only this exact GET delegates to
    // the route's mandatory PREFLIGHT_SECRET check before any database access.
    if (req.method === 'GET' && req.nextUrl.pathname === '/api/preflight'
        && req.headers.get('authorization')?.startsWith('Bearer ')) {
        return NextResponse.next();
    }

    // ─── GUEST SESSION COOKIE ─────────────────────
    // Generate/refresh guest_id before any routing so downstream
    // server components and API handlers can read it instantly.
    const guestId = await getOrCreateGuestId(req);
    const url = new URL(req.url);

    // Only set/refresh the cookie on page requests (not API)
    // so Clerk's auth header injection isn't interfered with.
    const isApi = req.nextUrl.pathname.startsWith('/api') || req.nextUrl.pathname.startsWith('/trpc');

    // ─── DESKTOP STATIC EXPORT BYPASS ──────────
    if (process.env.NEXT_PUBLIC_IS_DESKTOP === 'true') {
        const res = NextResponse.next();
        if (!isApi) {
            res.cookies.set(GUEST_COOKIE, guestId, {
                maxAge: GUEST_COOKIE_MAX_AGE,
                path: '/',
                sameSite: 'lax',
                secure: process.env.NODE_ENV === 'production',
                httpOnly: true,
            });
        }
        return res;
    }
    // ───────────────────────────────────────────

    // ─── REFERRAL TRACKING (runs on ALL page requests, no auth needed) ──────────
    // Only capture on page routes (not API), and only if ?ref= is present
    const { ref, platform, campaign } = parseReferralParams(req.nextUrl.searchParams);

    if (ref && !isApi) {
        // First-touch only: don't overwrite an existing cookie
        const existingRef = req.cookies.get(REFERRAL_COOKIE)?.value;

        if (!existingRef) {
            // We'll set the cookie on the response after routing resolves
            // Using a flag to apply after intlMiddleware or auth redirect
            req.headers.set('x-capture-ref', ref);
            req.headers.set('x-capture-platform', platform || 'direct');
            if (campaign) req.headers.set('x-capture-campaign', campaign);
        }
    }
    // ────────────────────────────────────────────────────────────────────────────

    if (isApi) {
        // IMPORTANT: Must return NextResponse.next() (not bare `return`) so Clerk
        // injects its internal auth headers. Without this, auth() calls inside
        // route handlers throw "Clerk can't detect usage of clerkMiddleware()".
        if (isPublicRoute(req)) {
            const res = NextResponse.next();
            // Attach guest_id as a cookie AND request header for downstream handlers
            res.cookies.set(GUEST_COOKIE, guestId, {
                maxAge: GUEST_COOKIE_MAX_AGE,
                path: '/',
                sameSite: 'lax',
                secure: process.env.NODE_ENV === 'production',
                httpOnly: true,
            });
            res.headers.set('x-guest-id', guestId);
            return res;
        }

        // DEV BYPASS (never in production): route handlers implement their own
        // ?dev_token= check, but Clerk middleware ran first and 401'd the request
        // before the handler could. Honor the same token here.
        if (process.env.NODE_ENV !== 'production' && process.env.DEV_BYPASS_TOKEN) {
            const devToken = req.nextUrl.searchParams.get('dev_token');
            if (devToken && devToken === process.env.DEV_BYPASS_TOKEN) {
                return NextResponse.next();
            }
        }

        const { userId } = await auth();
        if (!userId) {
            return new NextResponse(JSON.stringify({ error: 'Unauthorized' }), {
                status: 401,
                headers: { 'Content-Type': 'application/json' },
            });
        }
        return NextResponse.next();
    }

    let res: NextResponse;

    if (isPublicRoute(req)) {
        res = intlMiddleware(req) as NextResponse;
        // Set guest cookie on public pages so server components
        // can render guest state instantly (no layout shift).
        if (!isApi) {
            res.cookies.set(GUEST_COOKIE, guestId, {
                maxAge: GUEST_COOKIE_MAX_AGE,
                path: '/',
                sameSite: 'lax',
                secure: process.env.NODE_ENV === 'production',
                httpOnly: true,
            });
        }
    } else {
        const { userId, redirectToSignIn } = await auth();
        if (!userId) return redirectToSignIn();
        // Resolve old bookmarks before the dashboard layout fetches its sidebar.
        if (/^\/(?:[a-z]{2}\/)?dashboard\/?$/.test(req.nextUrl.pathname)) {
            const home = req.nextUrl.clone();
            home.pathname = home.pathname.replace(/dashboard\/?$/, 'weaver/genesis');
            return NextResponse.redirect(home);
        }
        res = intlMiddleware(req) as NextResponse;
    }

    // Apply referral cookies to the response if we captured a ref above
    const capturedRef = req.headers.get('x-capture-ref');
    if (capturedRef) {
        res.cookies.set(REFERRAL_COOKIE, capturedRef, {
            maxAge:   COOKIE_MAX_AGE,
            path:     '/',
            sameSite: 'lax',
            secure:   process.env.NODE_ENV === 'production',
            httpOnly: false, // Must be readable by client-side JS for capture API call
        });
        const capturedPlatform = req.headers.get('x-capture-platform');
        if (capturedPlatform) {
            res.cookies.set(PLATFORM_COOKIE, capturedPlatform, {
                maxAge:   COOKIE_MAX_AGE,
                path:     '/',
                sameSite: 'lax',
                secure:   process.env.NODE_ENV === 'production',
            });
        }
    }

    return res;
});

export const config = {
    matcher: [
        '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest|mp4)).*)',
        '/(api|trpc)(.*)',
    ],
};
