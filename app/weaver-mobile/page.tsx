import type { Metadata, Viewport } from 'next';
import { WexMobileShell } from '@/components/weaver-mobile/wex-mobile-shell';

export const viewport: Viewport = {
  // viewport-fit=cover enables iPhone safe-area insets (CSS env()) for the PWA.
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#0b0c0e' },
    { media: '(prefers-color-scheme: dark)', color: '#0b0c0e' },
  ],
};

export const metadata: Metadata = {
  title: 'Weaver Mobile — Genesis Discover',
  description:
    'Mobile PWA experience: Genesis Discover pulse expression, Explore, Sense, Play, Reframe.',
};

export default function WeaverMobilePage() {
  return <WexMobileShell />;
}
