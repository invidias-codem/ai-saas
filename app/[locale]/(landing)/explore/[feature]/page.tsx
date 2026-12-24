import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ExploreTour } from '@/components/explore/ExploreTour';
import { getFeature, readVenue } from '@/components/explore/explore-config';
import { redirectToModels, type ModelSearch } from '@/components/marketing/weaver/redirectToModels';

type Props = { params: Promise<{ feature: string }>; searchParams: ModelSearch };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const feature = getFeature((await params).feature);
  if (!feature) return { robots: { index: false } };
  const title = feature.name + ' · Explore Weaver';
  const path = '/en/explore/' + feature.slug;
  return {
    title, description: feature.description,
    alternates: { canonical: path },
    openGraph: { title, description: feature.description, url: path, images: ['/weaver/dusk.webp'] },
    twitter: { card: 'summary_large_image', title, description: feature.description, images: ['/weaver/dusk.webp'] },
  };
}

export default async function ExploreFeaturePage({ params, searchParams }: Props) {
  const { feature: slug } = await params;
  if (slug === 'expert' || slug === 'models') return redirectToModels(searchParams);
  const feature = getFeature(slug);
  if (!feature) notFound();
  const venue = readVenue((await searchParams).venue);
  return <ExploreTour key={feature.slug + venue} initialVenue={venue} slug={feature.slug} />;
}
