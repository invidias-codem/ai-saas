import type { Metadata } from 'next';
import { ExploreTour } from '@/components/explore/ExploreTour';
import { readVenue } from '@/components/explore/explore-config';

const title = 'Explore Weaver · Lattice OS';
const description = 'Plan a night under the stars in five interactive examples. Try a draft, trace a detail, design a poster, build a journal and follow the request.';

export const metadata: Metadata = {
  title, description,
  alternates: { canonical: '/en/explore' },
  openGraph: { title, description, url: '/en/explore', images: ['/weaver/dusk.webp'] },
  twitter: { card: 'summary_large_image', title, description, images: ['/weaver/dusk.webp'] },
};

export default async function ExplorePage({ searchParams }: {
  searchParams: Promise<{ venue?: string | string[] }>;
}) {
  const venue = readVenue((await searchParams).venue);
  return <ExploreTour key={venue} initialVenue={venue} />;
}
