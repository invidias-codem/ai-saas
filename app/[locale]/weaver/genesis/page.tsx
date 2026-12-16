import { auth } from '@clerk/nextjs/server';
import type { Metadata, Viewport } from 'next';
import { redirect } from 'next/navigation';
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
  const [{ locale }, { userId }] = await Promise.all([params, auth()]);
  if (!userId) redirect('/' + locale + '/sign-in');
  return <Genesis dashboardHref={'/' + locale + '/dashboard'} />;
}
