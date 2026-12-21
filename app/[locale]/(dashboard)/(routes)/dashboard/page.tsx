import { redirect } from 'next/navigation';
import { auth } from '@clerk/nextjs/server';

export const dynamic = 'force-dynamic';

export default async function DashboardPage({ params }: { params: Promise<{ locale: string }> }) {
  const [{ locale }, { userId }] = await Promise.all([params, auth()]);
  redirect('/' + locale + (userId ? '/weaver/genesis' : '/sign-in'));
}
