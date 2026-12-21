// Retain the authenticated endpoint for legacy schedulers during the moderation hold.
import { NextRequest, NextResponse } from 'next/server';
import { requireCronAuth } from '@/lib/security/cronAuth';

export async function GET(req: NextRequest) {
  const authFailure = requireCronAuth(req, {
    routeName: 'BlueskyDiscoverCron',
    secretEnvVars: ['BLUESKY_POST_SECRET', 'CRON_SECRET'],
  });
  if (authFailure) return authFailure;

  const secret = process.env.BLUESKY_POST_SECRET ?? process.env.CRON_SECRET;
  const authHeader = req.headers.get('authorization');
  const querySecret = req.nextUrl.searchParams.get('secret');
  const provided = authHeader?.replace('Bearer ', '').trim() ?? querySecret ?? '';

  if (secret && provided !== secret) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  return NextResponse.json({
    success: true, status: 'paused', reason: 'automated_engagement_disabled',
    processed: 0, responded: 0, replied: 0, liked: 0,
  });
}
