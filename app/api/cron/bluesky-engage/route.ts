// Retain the authenticated endpoint for legacy schedulers during the moderation hold.
import { NextRequest, NextResponse } from 'next/server';
import { requireCronAuth } from '@/lib/security/cronAuth';

export async function GET(req: NextRequest) {
  const authFailure = requireCronAuth(req, { routeName: 'BlueskyEngageCron' });
  if (authFailure) return authFailure;

  const cronSecret = process.env.CRON_SECRET;
  const authHeader = req.headers.get('authorization');
  const querySecret = req.nextUrl.searchParams.get('secret');
  const provided = authHeader?.replace('Bearer ', '').trim() ?? querySecret ?? '';

  if (cronSecret) {
    if (provided !== cronSecret.trim()) {
      return NextResponse.json(
        {
          error: 'Unauthorized',
          hint: 'Pass Authorization: Bearer <CRON_SECRET> header or ?secret=<CRON_SECRET>',
        },
        { status: 401 }
      );
    }
  } else {
    console.warn('[BlueskyEngageCron] CRON_SECRET is not set — endpoint is unprotected');
  }

  return NextResponse.json({
    success: true, status: 'paused', reason: 'automated_engagement_disabled',
    processed: 0, responded: 0, replied: 0, liked: 0,
  });
}
