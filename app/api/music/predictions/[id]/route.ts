// app/api/music/predictions/[id]/route.ts

import { readMusic } from '@/lib/media/weaverMusic';
import { models } from '@/lib/ucol/routing/adaptiveGeneration';
import { getClientIP } from '@/lib/security/apiAuth';
import { limitApiEndpoint } from '@/lib/security/rateLimit';
import { NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { env } from '@/lib/env'; // Your environment variables
import Replicate from 'replicate'; // Import the Replicate library

// Initialize the Replicate client
const replicate = new Replicate({
  auth: env.REPLICATE_API_TOKEN,
});

/**
 * GET handler to fetch the status of a specific Replicate prediction.
 */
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

    // 2. Get predictionId from the URL
    const { id: predictionId } = await params;
    if (!predictionId) {
      return new NextResponse(JSON.stringify({ error: "Prediction ID is required." }), {
        status: 400,
        headers: { "Content-Type": "application/json" }
      });
    }

    if (predictionId.startsWith('wvr_')) {
      const limit = await limitApiEndpoint(userId, getClientIP(request), 'query');
      if (!limit.success) return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
      return await readMusic(userId, predictionId);
    }

    // 3. Call Replicate to get the prediction status
    const prediction = await replicate.predictions.get(predictionId);

    if (prediction.model === models.music.id) {
      return NextResponse.json({ error: 'Audio unavailable' }, { status: 404 });
    }

    // 4. Return the full prediction object
    // Client will inspect prediction.status and prediction.output
    return NextResponse.json(prediction);

  } catch {
    return NextResponse.json({ error: 'Audio status unavailable' }, { status: 503 });
  }
}
