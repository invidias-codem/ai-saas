import { Metadata } from 'next';
import { WeaverStudio } from '@/components/weaver-studio/weaver-studio';
import '@/components/weaver-studio/pulse.css';

export const metadata: Metadata = {
  title: 'Weaver Studio — Companion Personalization',
  description:
    'Free personalization surface for your Weaver companion: name, expression colors, pulse geometry, sound, feedback, and accessibility preferences.',
};

export default function StudioPage() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <WeaverStudio />
    </main>
  );
}
