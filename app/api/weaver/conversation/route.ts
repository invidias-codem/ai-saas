import { waitUntil } from '@vercel/functions';
import { AuthorizedConversation } from '@/lib/ucol/routing/authorizedConversation';
import { NextResponse } from 'next/server';
import { requireAuth, AuthenticationError, getClientIP } from '@/lib/security/apiAuth';
import { limitApiEndpoint } from '@/lib/security/rateLimit';
import { requireCreationPlan, PlanAuthorizationError } from '@/lib/security/creationPlan';
import { findOwnedWeaverThread, touchNote } from '@/lib/conversations/weaver';
import { adaptiveRequest } from '@/lib/ucol/routing/adaptiveGeneration';
import { adaptiveEnabled } from '@/lib/ucol/routing/generationPolicy';
import { generationRequest } from '@/lib/ucol/routing/generation';
import { dispatchGeneration } from '@/lib/ucol/routing/dispatchGeneration';
import { POST as sendChat } from '@/app/api/chat/route';
import { POST as analyzeUpload } from '@/app/api/analyze-upload/route';
import { POST as signUpload } from '@/app/api/storage/sign/route';
import { POST as decide } from '@/app/api/approval/resume/route';

export const maxDuration = 300;

export async function POST(request: Request) {
  const operation = request.headers.get('X-Weaver-Operation') ?? '';
  const failure = (status: number, message: string) => NextResponse.json({ message }, { status });
  try {
    const { userId } = await requireAuth();
    if (!['sign', 'chat', 'attach', 'generate', 'suggest', 'approval', 'status'].includes(operation)) return failure(404, 'Unknown operation');
    const rate = await limitApiEndpoint('weaver:' + userId, getClientIP(request), 'query');
    if (!rate.success) return failure(429, 'Too many requests');
    await requireCreationPlan(userId);
    if (operation === 'sign') return await signUpload(request);
    if (operation === 'approval') return await decide(request);
    const body = await request.clone().json().catch(() => null);
    if (typeof body?.conversationId !== 'string' || !body.conversationId) {
      return failure(400, 'Conversation required');
    }
    const thread = await findOwnedWeaverThread(userId, body.conversationId);
    if (!thread) return failure(404, 'Conversation unavailable');
    if (operation === 'status') {
      const { readWeaverJob } = await import('@/lib/trigger/weaverJobs');
      return await readWeaverJob({
        userId, workspaceId: thread.workspace.id, conversationId: thread.id, requestId: body.requestId,
      }, body.observe);
    }
    if (operation === 'suggest') {
      if (!(await limitApiEndpoint(userId, getClientIP(request), 'ai')).success) return failure(429, 'Too many requests');
      const { suggestionRequest, suggestGenerationTool } = await import('@/lib/ucol/routing/suggestGenerationTool');
      const parsed = suggestionRequest.safeParse(body);
      if (!parsed.success || parsed.data.conversationId !== thread.id) return failure(400, 'Invalid generation suggestion');
      const format = await suggestGenerationTool(parsed.data.prompt, thread.workspace.id, request.signal);
      return Response.json({ format }, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    if (operation === 'generate') {
      if (adaptiveEnabled() && body.task?.format !== 'code' && body.task?.format !== 'html') {
        const parsed = adaptiveRequest.safeParse(body);
        if (!parsed.success || parsed.data.conversationId !== thread.id) {
          return failure(400, 'Review the current generation settings and confirm');
        }
        const { executeAdaptive } = await import('@/lib/ucol/routing/executeAdaptive');
        const result = await executeAdaptive(request, userId, parsed.data, thread.workspace.id);
        if (result.ok) waitUntil(touchNote(userId, thread, parsed.data.task.prompt));
        return result;
      }
      const parsed = generationRequest.safeParse(body);
      if (!parsed.success) return failure(400, 'Review the generation settings and confirm');
      const task = parsed.data.task;
      if (task.format === 'code' && task.mode === 'full') {
        if (!(await limitApiEndpoint(userId, getClientIP(request), 'ai')).success) return failure(429, 'Too many requests');
        const { enqueueFullBuild } = await import('@/lib/trigger/weaverJobs');
        const receipt = await enqueueFullBuild({ userId, workspaceId: thread.workspace.id,
          conversationId: thread.id, requestId: parsed.data.requestId ?? crypto.randomUUID() }, task.prompt);
        if (!receipt) return failure(503, 'Build worker unavailable');
        waitUntil(touchNote(userId, thread, task.prompt));
        return Response.json(receipt, { status: 202, headers: { 'Cache-Control': 'private, no-store' } });
      }
      const result = await dispatchGeneration(request, thread.id, task, parsed.data.requestId);
      if (result.ok) waitUntil(touchNote(userId, thread, parsed.data.task.prompt));
      return result;
    }
    if (operation === 'attach' && !body.fileData && !body.fileDataList) return failure(400, 'File required');
    if (operation === 'chat' && (body.fileData || body.fileDataList)) return failure(400, 'Use attachment analysis');
    const scoped = new AuthorizedConversation(request, {
      owner: userId, conversationId: thread.id, workspaceId: thread.workspace.id, profileId: thread.profileId,
    });
    const result = await (operation === 'chat' ? sendChat(scoped) : analyzeUpload(scoped));
    if (result.ok) waitUntil(touchNote(userId, thread, body.prompt));
    return result;
  } catch (error) {
    if (error instanceof AuthenticationError) return failure(401, 'Sign in to continue');
    if (error instanceof PlanAuthorizationError) return NextResponse.json({ message: 'Weaver Premium required' },
      { status: 403, headers: { 'X-Weaver-Access': 'premium-required' } });
    return failure(503, 'Weaver is unavailable. Try again later.');
  }
}
