// app/api/code/route.ts
//
// Phase 2 refactor: atomic thin transport.
// Route now owns ONLY: custom file validation + direct execution sandbox.
// Everything else (auth, rate-limit, context, billing, execution, post-gen, response) is delegated.
import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { runCodeEngine } from '@/lib/llm/codeEngine';
import { GoogleGenerativeAI, HarmCategory, HarmBlockThreshold, Part } from "@google/generative-ai";
import { validateRequestSize, ValidationError, fileUploadSchema } from '@/lib/security/inputValidation';
import { CODE_MODELS } from '@/lib/llm/codeModels';
import { setupUcolSession } from '@/lib/ucol/sessionHandler';
import { runRuntimeBridge } from '@/lib/ucol/runtimeBridge';
import { isolatedRunner } from '@/lib/execution/isolatedRunner';
import type { FileAttachmentInput } from '@/lib/types/attachments';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    // --- Direct execution path (before auth) --------------------------
    const bypassToken = process.env.LATTICE_CODE_BYPASS_TOKEN;
    const isDevBypass = !!bypassToken && process.env.NODE_ENV !== 'production';

    const contentType = req.headers.get('content-type') || '';
    let executeBody: { code?: string; language?: string; timeoutMs?: number; workflow?: boolean } | null = null;
    if (contentType.includes('application/json')) {
      try {
        executeBody = await req.json();
      } catch {
        executeBody = null;
      }
    }

    if (executeBody && executeBody.code && typeof executeBody.code === 'string') {
      if (isDevBypass) {
        const provided = req.headers.get('x-lattice-bypass');
        if (!provided || provided !== bypassToken) {
          return new Response(JSON.stringify({ error: 'Missing bypass token' }), { status: 401 });
        }
      }

      const language = (executeBody.language === 'python' || executeBody.language === 'javascript' || executeBody.language === 'typescript' || executeBody.language === 'sh')
        ? executeBody.language
        : 'typescript';
      const timeoutMs = typeof executeBody.timeoutMs === 'number' ? executeBody.timeoutMs : 10_000;

      const traceId = req.headers.get('x-lattice-trace-id') || randomUUID();

      let executionResult: { executionId: string; exitCode: number | null; stdout: string; stderr: string; timedOut: boolean; durationMs: number } | null = null;

      executionResult = await isolatedRunner.execute({
        code: executeBody.code as string,
        language,
        timeoutMs,
        traceId,
        env: {
          LATTICE_WORKSPACE_ID: 'direct',
          LATTICE_USER_ID: 'direct',
        },
      });

      const responseBody: any = { ...executionResult };

      if (executeBody.workflow) {
        const { durableEngine } = await import('@/lib/ucol/runtime/durableEngine');
        const context = await durableEngine.startWorkflow('execute', {
          code: executeBody.code as string,
          language,
          timeoutMs,
        });

        await durableEngine.executeStep(context, async () => {
          return executionResult;
        });

        return new Response(JSON.stringify({ workflowId: context.workflowId, ...responseBody }), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'X-Lattice-Trace-Id': traceId,
          },
        });
      }

      return new Response(JSON.stringify(responseBody), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'X-Lattice-Trace-Id': traceId,
        },
      });
    }

    // --- Phase 2: session bootstrap ----------------------------------
    let session;
    try {
      session = await setupUcolSession({
        req,
        maxRequestSizeBytes: 10 * 1024 * 1024,
        surface: 'api',
        strictValidation: true,
        requestBody: executeBody ?? undefined,
      });
    } catch (sessionErr: any) {
      console.error('[code] session bootstrap failed', sessionErr);
      return NextResponse.json(
        { error: 'Session setup failed', details: sessionErr?.message || String(sessionErr) },
        { status: 500 }
      );
    }
    if (session.errorResponse) return session.errorResponse;

    const { user, clerkUser, body, resolvedContext } = session;
    const {
      messages,
      currentUserPrompt,
      fileData,
      model = 'fast',
      activeRepo,
    } = body;

    let modelConfig = CODE_MODELS[model] || CODE_MODELS.fast;

    // --- Custom file validation (code-specific) -----------------------
    if (fileData) {
      const fileValidation = fileUploadSchema.safeParse(fileData);
      if (!fileValidation.success) {
        return NextResponse.json(
          { error: 'Invalid file data', details: fileValidation.error.flatten() },
          { status: 400 }
        );
      }
      if (fileData.base64Data) {
        const estimatedSize = fileData.base64Data.length * 0.75;
        if (estimatedSize > 5 * 1024 * 1024) {
          return NextResponse.json(
            { error: 'File too large', details: 'Maximum inline file size is 5MB' },
            { status: 400 }
          );
        }
      }
    }

    // --- PDF text extraction -------------------------------------------
    let pdfExtractedText: string | null = null;
    if (fileData && (fileData.mimeType === 'application/pdf' || fileData.name?.toLowerCase().endsWith('.pdf'))) {
      try {
        const { extractPdfText } = await import('@/lib/fileProcessing/pdfExtractor');
        pdfExtractedText = await extractPdfText(fileData);
        console.log(`[CodeRoute] PDF extracted: ${pdfExtractedText.length} chars`);
      } catch (err) {
        console.error('[CodeRoute] PDF extraction failed:', err);
      }
    }

    if (!messages && (!currentUserPrompt && !fileData)) {
      return new NextResponse("Messages or prompt/file are required", { status: 400 });
    }

    if (messages && Array.isArray(messages) && messages.length > 100) {
      return NextResponse.json(
        { error: 'Validation Error', details: 'Maximum 100 messages allowed in history' },
        { status: 400 }
      );
    }

    const requestId = req.headers.get('x-request-id') || randomUUID();

    // --- Phase 2: delegate to bridge ---------------------------------
    try {
      // If PDF was extracted, inject extractedText into the body's fileData
      // so the code engine receives readable text instead of raw binary
      const modifiedBody = pdfExtractedText && body.fileData
        ? {
            ...body,
            fileData: {
              name: body.fileData.name,
              type: body.fileData.type,
              mimeType: body.fileData.mimeType || body.fileData.type,
              sizeBytes: body.fileData.sizeBytes,
              extractedText: pdfExtractedText,
            }
          }
        : body;

      return await runRuntimeBridge({
        signal: req.signal,
        surface: 'code',
        session,
        requestId,
        featureType: 'code',
        body: modifiedBody,
        execute: async ({ resolved: ctx, rawInput, messages: msgs, fileData: attachedFileData }) => {
          try {
            const history = (msgs || []).slice(0, -1).map((msg: {
              role: string;
              text: string;
              fileData?: FileAttachmentInput;
            }) => {
              const parts: Part[] = [{ text: msg.text || '' }];
              if (msg.fileData && msg.fileData.base64Data) {
                parts.push({
                  inlineData: {
                    mimeType: msg.fileData.mimeType || msg.fileData.type || 'text/plain',
                    data: msg.fileData.base64Data
                  }
                });
              }
              return {
                role: msg.role === 'bot' ? 'model' : 'user',
                parts,
              };
            });

            const {
              responseText,
              completion,
              modelConfig: finalModelConfig,
              routingDecision,
              intelligentFacts,
              userContext
            } = await runCodeEngine({
              userId: user.userId,
              clerkUser,
              userQuery: rawInput,
              history,
              fileData: attachedFileData ?? undefined,
              activeRepo,
              initialModelConfig: modelConfig,
              resolvedContext: ctx,
              requestId,
              messagesLength: msgs?.length || 0,
              surface: 'web',
            });

            // Reasoning-only / empty-body guard: NIM's "first token" log can
            // include reasoning tokens, so a nominally-successful provider
            // request can still produce no visible answer. Refuse at the
            // boundary and let runtimeBridge surface a typed failure.
            const visible = (responseText ?? '').trim();
            if (!visible) {
              console.warn('[code] empty completion', { model: finalModelConfig?.modelId, requestId });
              throw new Error('Provider returned an empty or reasoning-only response. Please try again.');
            }

            return { text: visible, completion, modelId: finalModelConfig.modelId, routingDecision, intelligentFacts, userContext };
          } catch (engineErr: any) {
            console.error('[code] engine execution failed', engineErr);
            throw new Error(`Code engine failed: ${engineErr?.message || String(engineErr)}`);
          }
        },
      });
    } catch (bridgeErr: any) {
      console.error('[code] runtimeBridge failed', bridgeErr);
      const message = bridgeErr?.message || String(bridgeErr);
      const isProviderAuth = /Claude API key is invalid or missing/i.test(message);
      const isProviderModel = /Claude model not found/i.test(message);
      const isProviderRateLimit = /Claude rate limit exceeded/i.test(message);
      
      let status = 500;
      let userError = 'Code generation failed';
      let userDetails = process.env.NODE_ENV === 'production'
        ? 'An unexpected error occurred'
        : message;

      if (isProviderAuth) {
        status = 401;
        userError = 'Claude API key required';
        userDetails = 'Add your Anthropic API key in Settings > API Keys to use the Quality model.';
      } else if (isProviderModel) {
        status = 400;
        userError = 'Claude model unavailable';
        userDetails = message;
      } else if (isProviderRateLimit) {
        status = 429;
        userError = 'Claude rate limit exceeded';
        userDetails = 'Please wait a moment and try again.';
      } else if (message.includes('Insufficient credits')) {
        status = 402;
        userError = 'Insufficient credits';
        userDetails = 'Weaver Code requires credits before generation starts.';
      } else if (message.includes('empty or reasoning-only response')) {
        status = 502;
        userError = 'Provider returned an empty response';
        userDetails = 'The model finished without producing a usable answer. Try again or switch models.';
      }

      return NextResponse.json(
        {
          error: userError,
          details: userDetails,
          ...(process.env.NODE_ENV !== 'production' ? { stack: bridgeErr?.stack } : {}),
        },
        { status }
      );
    }

  } catch (error: any) {
    if (error instanceof ValidationError) {
      return NextResponse.json({
        error: 'Validation Error',
        details: error.message
      }, { status: 400 });
    }
    return NextResponse.json(
      {
        error: "Internal Server Error",
        details: error?.response?.data?.error?.message || error.message || "An unknown error occurred"
      },
      { status: 500 }
    );
  }
}
