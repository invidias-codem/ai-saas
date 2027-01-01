import { adaptiveEnabled, generationPricing } from '@/lib/ucol/routing/generationPolicy';
import { auth } from '@clerk/nextjs/server';
import { notFound, redirect } from 'next/navigation';
import ChatClient from '@/app/[locale]/(dashboard)/(routes)/conversation/[id]/client';
import { ThreadBoundary } from '@/components/weaver-genesis/ThreadIdentity';
import { restoreMedia } from '@/lib/ucol/routing/generation';
import { findOwnedWeaverThread } from '@/lib/conversations/weaver';
import { requireCreationPlan, PlanAuthorizationError } from '@/lib/security/creationPlan';
import { supabaseAdmin } from '@/lib/supabaseClient';
import './thread.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Conversation · Weaver', robots: { index: false, follow: false } };

export default async function ThreadPage({ params }: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const [{ locale, id }, { userId, orgId }] = await Promise.all([params, auth()]);
  if (!userId) redirect('/' + locale + '/sign-in');
  const home = '/' + locale + '/weaver/genesis';
  await requireCreationPlan(userId).catch(error => {
    if (error instanceof PlanAuthorizationError) redirect(home + '#history');
    throw error;
  });
  const thread = await findOwnedWeaverThread(userId, id);
  if (!thread || !supabaseAdmin) notFound();
  const [pricing, { data, error }] = await Promise.all([
    adaptiveEnabled() ? generationPricing(userId).then(value => value ?? 'unavailable' as const).catch(() => 'unavailable' as const) : null,
    supabaseAdmin.from('messages')
    .select('id, role, content, created_at, metadata').eq('conversation_id', thread.id)
    .order('created_at', { ascending: true }),
  ]);
  if (error) throw new Error('Could not load conversation history');
  const profile = thread.profileId ? (await supabaseAdmin.from('operating_profiles')
    .select('name, mode').eq('id', thread.profileId).eq('user_id', userId).maybeSingle()).data : null;
  const initialMessages = (data ?? []).map(message => ({
    id: message.id,
    role: message.role === 'assistant' ? 'bot' : message.role,
    text: message.content,
    timestamp: new Date(message.created_at).toISOString(),
    sources: [],
    media: message.role === 'bot' ? [restoreMedia(message.metadata?.weaverMedia)].filter(Boolean) : undefined,
  }));
  return (
    <ThreadBoundary conversation={thread.id} pricing={pricing} key={thread.id} owner={userId} organization={orgId ?? null} home={home}>
      <ChatClient
        weaverHome={home}
        conversationId={thread.id}
        initialMessages={initialMessages}
        conversationContext={{
          ownerId: userId,
          workspaceId: thread.workspace.id,
          workspaceName: thread.workspace.name,
          operatingProfileId: thread.profileId,
          operatingProfileName: profile?.name ?? null,
          operatingProfileMode: profile?.mode ?? null,
        }}
      />
    </ThreadBoundary>
  );
}
