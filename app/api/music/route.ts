// app/api/music/route.ts
// (Optimized for asynchronous polling — generation/debiting delegated to lib/media/music)

import { NextResponse } from "next/server";
import { AuthenticationError, AuthorizationError, requireAuth, handleAuthError, getClientIP } from '@/lib/security/apiAuth';
import { limitApiEndpoint } from '@/lib/security/rateLimit';
import { musicGenerationSchema, ValidationError } from '@/lib/security/inputValidation';
import { createMusicPrediction, CreditInsufficientError } from "@/lib/media/music";

export async function POST(req: Request) {

  try {
    // 1. Authentication
    const user = await requireAuth();
    const ip = getClientIP(req);

    // 2. Rate Limiting (Music generation - expensive, strict limits)
    const rateLimit = await limitApiEndpoint(user.userId, ip, 'ai');
    if (!rateLimit.success) {
      return NextResponse.json(
        { error: 'Too many requests', message: 'Music generation rate limit exceeded' },
        {
          status: 429,
          headers: {
            'Retry-After': String(Math.ceil((rateLimit.reset - Date.now()) / 1000)),
            'X-RateLimit-Remaining': String(rateLimit.remaining)
          }
        }
      );
    }

    // 3. Input Validation
    const body = await req.json();
    const validation = musicGenerationSchema.safeParse(body);

    if (!validation.success) {
      console.warn("Invalid request body for /api/music:", validation.error.flatten());
      return new NextResponse(JSON.stringify({
        error: "Invalid input.",
        details: validation.error.flatten().fieldErrors
      }), {
        status: 400,
        headers: { "Content-Type": "application/json" }
      });
    }

    const input = validation.data;
    const prompt = input.prompt;

    // 4. Rate/Credit Check + generation (delegated to shared core for consistent
    //    deduction across both the route and the agent tool).
    const idempotencyKey = req.headers.get('idempotency-key') || `music-${user.userId}-${Date.now()}`;

    let prediction;
    try {
      const result = await createMusicPrediction(
        {
          prompt: input.prompt,
          duration: input.duration,
          model_version: (input as any).model_version,
          output_format: (input as any).output_format,
          normalization_strategy: (input as any).normalization_strategy,
        },
        user.userId,
        idempotencyKey
      );
      prediction = result.prediction;
    } catch (error: any) {
      if (error instanceof CreditInsufficientError) {
        return NextResponse.json(
          {
            error: 'Insufficient credits',
            message: error.message,
            remaining: error.remaining,
          },
          { status: 402 }
        );
      }
      throw error;
    }

    return NextResponse.json(prediction, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error: unknown) {
    if (error instanceof AuthenticationError || error instanceof AuthorizationError) {
      return handleAuthError(error);
    }
    if (error instanceof ValidationError) {
      return NextResponse.json({ error: 'Validation Error' }, { status: 400 });
    }
    return NextResponse.json({ error: 'Music submission unavailable' }, { status: 503 });
  }
}
