// app/api/music/predictions/[id]/route.ts

import { readMusic } from '@/lib/media/weaverMusic';
import { getClientIP } from '@/lib/security/apiAuth';
import { limitApiEndpoint } from '@/lib/security/rateLimit';
import { NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // 1. Clerk Authentication
    const { userId } = await auth();
    if (!userId) {
      return new NextResponse(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" }
      });
    }

    const limit = await limitApiEndpoint(userId, getClientIP(request), 'query');
    if (!limit.success) return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    return await readMusic(userId, (await params).id);
  } catch {
    return NextResponse.json({ error: 'Audio status unavailable' }, { status: 503 });
  }
}
