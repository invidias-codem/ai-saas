import { cookies } from 'next/headers';
import { GuestSyncRouter } from '@/app/[locale]/(dashboard)/(routes)/dashboard/GuestSyncRouter';
import { auth } from '@clerk/nextjs/server';
import type { Metadata, Viewport } from 'next';
import { redirect } from 'next/navigation';
import { weaverAccess } from '@/lib/conversations/weaver';
import { Genesis } from '@/components/weaver-genesis/Genesis';
import '@/components/weaver-genesis/genesis.css';

export const metadata: Metadata = {
  title: 'Weaver Genesis · Lattice OS',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: '#131116', viewportFit: 'cover' };

export default async function WeaverGenesisPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const [{ locale }, { userId, orgId }] = await Promise.all([params, auth()]);
  if (!userId) redirect('/' + locale + '/sign-in');
  if ((await cookies()).get('pending_guest_sync')) return <GuestSyncRouter />;
  const access = await weaverAccess(userId);
  return <Genesis locale={locale} owner={userId} organization={orgId ?? null} access={access} />;
}
