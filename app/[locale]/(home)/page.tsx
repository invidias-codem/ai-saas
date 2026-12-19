import type { Metadata } from 'next';
import { MineralLaunch } from '@/components/marketing/product-hunt/MineralLaunch';
import { WeaverHome } from './WeaverHome';
import './home.css';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  if ((await params).locale !== 'en') return {};
  const title = 'Meet Weaver · Lattice OS';
  const description = 'Explore an idea, shape a draft and plan your next step with Weaver.';
  return {
    title, description,
    robots: { index: false, follow: false },
    openGraph: { title, description, images: ['/weaver/dusk.webp'] },
    twitter: { card: 'summary_large_image', title, description, images: ['/weaver/dusk.webp'] },
  };
}

export default async function HomePage({ params }: Props) {
  const { locale } = await params;
  if (locale !== 'en') return <MineralLaunch />;
  return <WeaverHome locale={locale} />;
}
