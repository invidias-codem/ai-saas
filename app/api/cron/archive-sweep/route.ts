import { supabaseAdmin } from '@/lib/supabaseClient';
import { createArchivalQueue } from '@/lib/queue/archivalQueue';
import { requireCronAuth } from '@/lib/security/cronAuth';

export async function GET(req: Request) {
  const authFailure = requireCronAuth(req, { routeName: 'ArchiveSweepCron' });
  if (authFailure) return authFailure;
  let queued = 0;
  try {
    const enqueue = createArchivalQueue();
    if (!supabaseAdmin || !enqueue) return Response.json({ error: 'Archival unavailable' }, { status: 503 });
    const threshold = new Date(Date.now() - 7 * 86400000).toISOString();
    const { data, error } = await supabaseAdmin.from('workspace_documents')
      .select('id,updated_at').eq('storage_state','WARM').lt('updated_at',threshold)
      .order('updated_at').limit(10);
    if (error || !Array.isArray(data)) throw new Error();
    for (const row of data) {
      // A competing sweep or a concurrent edit invalidates this selection.
      const claim = await supabaseAdmin.from('workspace_documents')
        .update({ storage_state: 'COMPRESSING' })
        .eq('id',row.id).eq('storage_state','WARM').eq('updated_at',row.updated_at)
        .select('id').maybeSingle();
      if (claim.error) throw new Error();
      if (!claim.data) continue;
      // An ambiguous timeout can occur after acceptance. Never requeue the
      // same document blindly or leave the rest of the batch claimed.
      await enqueue(claim.data.id);
      queued++;
    }
    return Response.json({ queued });
  } catch {
    return Response.json({ error: 'Archive sweep incomplete', queued, reconciliationRequired: true }, { status: 503 });
  }
}
