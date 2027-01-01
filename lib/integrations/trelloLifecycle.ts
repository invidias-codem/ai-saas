import { randomUUID } from 'node:crypto';
import { auth } from '@clerk/nextjs/server';
import { appBaseUrl } from '@/lib/appUrl';
import { env } from '@/lib/env';
import { db } from '@/lib/firebaseAdmin';
import { decrypt, encrypt } from '@/lib/encryption';
import { getClientIP } from '@/lib/security/apiAuth';
import { limitApiEndpoint } from '@/lib/security/rateLimit';
import { trelloKey, trelloRecord, TrelloClient, TrelloProviderError } from '@/lib/trello';

const reply = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });
const absent = () => reply({ connected: false, status: 'not_connected', hasStoredCredential: false });
const pending = () => reply({ connected: false, status: 'revocation_pending', hasStoredCredential: true }, 503);
const conflict = () => reply({ error: 'Connection changed. Reload settings.' }, 409);

export async function trelloLifecycle(req: Request, action: 'auth'|'connect'|'status'|'disconnect') {
  try {
    const { userId } = await auth();
    if (!userId) return reply({error:'Unauthorized'},401);
    const rate = await limitApiEndpoint(userId, getClientIP(req), action === 'status' ? 'query' : 'mutation');
    if (!rate.success) return reply({error:'Too many requests'},429);
    const key = trelloKey();
    const record = trelloRecord(userId);
    if (action !== 'status') {
      const origin = appBaseUrl(env.NEXT_PUBLIC_APP_URL);
      if (!origin.startsWith('https://') || (action !== 'auth' && req.headers.get('origin') !== origin)) {
        return reply({error:'Origin unavailable'},403);
      }
      if (action === 'auth') {
        const state = randomUUID();
        const started = await db.runTransaction(async tx => {
          if ((await tx.get(record)).data()?.accessToken) return false;
          tx.set(record, { state, expiresAt: Date.now() + 600000, isConnected: false });
          return true;
        });
        if (!started) return conflict();
        const target = new URL('https://trello.com/1/authorize');
        target.search = new URLSearchParams({ key, name: 'Lattice OS', expiration: 'never', scope:'read,write',
          response_type:'token', return_url: origin + '/settings?trello=connect&state=' + state }).toString();
        return new Response(null,{status:302,headers:{Location:target.href,'Cache-Control':'no-store'}});
      }
    }

    if (action === 'connect') {
      if (!req.headers.get('content-type')?.startsWith('application/json')) return reply({error:'Expected JSON'},400);
      const body = await req.json().catch(()=>null);
      if (typeof body?.state !== 'string' || typeof body.token !== 'string' ||
          !/^[A-Za-z0-9_-]{16,512}$/.test(body.token)) return reply({error:'Invalid authorization'},400);
      // Consume once before provider access. A reconnect or disconnect during
      // verification invalidates the attempt, including after a provider timeout.
      const attempt = randomUUID();
      const valid = await db.runTransaction(async tx => {
        const row = (await tx.get(record)).data();
        if (!row || row.accessToken || row.state !== body.state || !(row.expiresAt > Date.now())) return false;
        tx.set(record, { attempt, expiresAt: row.expiresAt, isConnected: false });
        return true;
      });
      if (!valid) return conflict();
      const member = await new TrelloClient(key, body.token).member();
      const accessToken = encrypt(body.token);
      const stored = await db.runTransaction(async tx => {
        const row = (await tx.get(record)).data();
        if (!row || row.attempt !== attempt || !(row.expiresAt > Date.now())) return false;
        tx.set(record, { accessToken, memberId: member.id, username: member.username, isConnected:true, updatedAt:new Date() });
        return true;
      });
      if (!stored) return conflict();
      return reply({connected:true,status:'connected_verified',username:member.username,hasStoredCredential:true});
    }

    if (action === 'disconnect') {
      const encrypted = await db.runTransaction(async tx => {
        const row = (await tx.get(record)).data();
        if (!row?.accessToken) {
          if (row) tx.delete(record);
          return null;
        }
        tx.update(record, {isConnected:false, revocationPending:true});
        return row.accessToken as string;
      });
      if (!encrypted) return absent();
      try {
        await new TrelloClient(key, decrypt(encrypted)).revoke();
      } catch {
        // Local access remains disabled. Preserve the encrypted record for retry.
        return pending();
      }
      const removed = await db.runTransaction(async tx => {
        const row = (await tx.get(record)).data();
        if (!row) return true;
        if (row.accessToken !== encrypted || !row.revocationPending) return false;
        tx.delete(record);
        return true;
      });
      return removed ? absent() : conflict();
    }

    const row = (await record.get()).data();
    if (!row?.accessToken) return absent();
    if (row.revocationPending) return pending();
    if (row.isConnected !== true) return reply({connected:false,status:'unverified',hasStoredCredential:true});
    const member = await new TrelloClient(key,decrypt(row.accessToken)).member();
    if (row.memberId && member.id !== row.memberId) return conflict();
    const current = (await record.get()).data();
    if (current?.accessToken !== row.accessToken || current?.isConnected !== true || current?.revocationPending) return conflict();
    return reply({connected:true,status:'connected_verified',username:member.username,hasStoredCredential:true});
  } catch (error) {
    if (error instanceof TrelloProviderError && [401,403].includes(error.status)) {
      return reply({connected:false,status:'expired_reconnect_required'},403);
    }
    return reply({connected:false,status:'provider_unavailable'},503);
  }
}
