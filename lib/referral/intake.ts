import { z } from 'zod';
import { env } from '@/lib/env';
import { requireAuth, handleAuthError, getClientIP } from '@/lib/security/apiAuth';
import { limitApiEndpoint } from '@/lib/security/rateLimit';
import { supabaseAdmin } from '@/lib/supabaseClient';
import { applicationSchema, receiptSchema } from './application';

const reply = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });
const unavailable = () => reply({ error: 'Application service unavailable' }, 503);
const columns = 'id,status,created_at';
const decision = z.object({ id: z.string().uuid(), status: z.enum(['approved','declined']) }).strict();

async function readInput(req: Request) {
  if (req.headers.get('content-type')?.split(';')[0].trim() !== 'application/json' || !req.body) return null;
  const reader = req.body.getReader();
  let size = 0;
  let raw = '';
  const decoder = new TextDecoder('utf-8', {fatal:true});
  try {
    for (;;) {
      const {value,done} = await reader.read();
      if (done) return JSON.parse(raw + decoder.decode());
      size += value.byteLength;
      if (size > 16384) {
        await reader.cancel();
        return null;
      }
      raw += decoder.decode(value,{stream:true});
    }
  } catch { return null; }
}

export async function handleApplication(req: Request, operation: 'status'|'submit'|'pending'|'review') {
  let user;
  try { user = await requireAuth(); } catch (error) { return handleAuthError(error); }
  const { userId } = user;
  try {
    const write = operation === 'submit' || operation === 'review';
    const rate = await limitApiEndpoint(userId, getClientIP(req), write ? 'mutation' : 'query');
    if (!rate.success) return reply({ error: 'Too many requests' }, 429);
    const reviewers = (env.CREATOR_REVIEWER_IDS ?? '').split(',').map(v => v.trim()).filter(v => /^user_[A-Za-z0-9]+$/.test(v));
    if ((operation === 'pending' || operation === 'review') && !reviewers.includes(userId)) {
      return reply({ error: 'Reviewer access required' }, 403);
    }
    if (!supabaseAdmin) return unavailable();
    const db = () => supabaseAdmin!.from('creator_applications');

    if (operation === 'pending') {
      const { data, error } = await db().select('id,status,created_at,application')
        .eq('status','pending').neq('user_id',userId).order('created_at').limit(25);
      if (error || !Array.isArray(data)) return unavailable();
      return reply({ applications: data.map(row => ({
        ...receiptSchema.parse(row), application: applicationSchema.parse(row.application),
      })) });
    }
    if (operation === 'review') {
      const input = decision.safeParse(await readInput(req));
      if (!input.success) return reply({ error: 'Invalid decision' }, 400);
      const { data, error } = await db().update({
        status: input.data.status, reviewed_by: userId, reviewed_at: new Date().toISOString(),
      }).eq('id',input.data.id).eq('status','pending').neq('user_id',userId)
        .select(columns).maybeSingle();
      if (error) return unavailable();
      if (!data) return reply({ error: 'No pending application' }, 409);
      const receipt = receiptSchema.parse(data);
      if (receipt.id !== input.data.id || receipt.status !== input.data.status) return unavailable();
      return reply({ receipt });
    }
    if (operation === 'submit') {
      if (!reviewers.length) return unavailable();
      const input = applicationSchema.safeParse(await readInput(req));
      if (!input.success) return reply({ error: 'Invalid application' }, 400);
      const { data, error } = await db().insert({ user_id: userId, application: input.data })
        .select(columns).single();
      if (!error) return reply({ receipt: receiptSchema.parse(data), existing: false }, 201);
      if (error.code !== '23505') return unavailable();
    }
    // Identical response for status and replay. Never overwrite the first submission.
    const { data, error } = await db().select(columns).eq('user_id',userId).maybeSingle();
    if (error || (!data && operation === 'submit')) return unavailable();
    return reply({ receipt: data ? receiptSchema.parse(data) : null, existing: !!data });
  } catch { return unavailable(); }
}
