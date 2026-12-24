'use client';

import { usePathname } from 'next/navigation';
import { createContext, useContext, type ReactNode } from 'react';
import { FOUNDER_LINKEDIN_URL } from '@/lib/constants/contact';
import { ArrowUpRight, ArrowRight, ArrowDown, Check } from 'lucide-react';
import { InstallButton } from '@/components/install/install-provider';
import { tones, usePreviewTone } from './identity';
import { destinationFor, type Destination } from './thread';
import { ThreadArt } from './ThreadArt';

type Preview = { page: Destination; palette: ReturnType<typeof usePreviewTone> };
const PreviewContext = createContext<Preview | null>(null);

export function PublicFrame({ children }: { children: ReactNode }) {
  const page = destinationFor(usePathname() ?? '');
  const palette = usePreviewTone();
  return (
    <PreviewContext.Provider value={page ? { page, palette } : null}>
      <div className={`flex min-h-dvh flex-col bg-background text-foreground${page ? ' weaver-pages' : ''}`}
        data-page={page} data-tone={page ? palette[0] : undefined}>
        {children}
      </div>
    </PreviewContext.Provider>
  );
}

const intros: Record<Exclude<Destination, 'docs' | 'models' | 'explore'>, {
  label: string; title: string; accent: string; copy: string; links: [string, string][];
}> = {
  sovereign: {
    label: 'Behind Weaver',
    title: 'Lattice', accent: 'OS',
    copy: 'A conversation can start with a question and end with working code. Lattice OS connects Weaver to the models, memory and tools along the way.',
    links: [['#infrastructure', 'Explore infrastructure'], ['/en/onboarding', 'Start setup']],
  },
  downloads: {
    label: 'Downloads',
    title: 'Get', accent: 'Lattice OS',
    copy: 'Start on your phone, move to the desktop, or work from the command line. Choose a version for your device and check its release status.',
    links: [['#desktop-downloads', 'Desktop'], ['#platforms', 'Command line']],
  },
  blog: {
    label: 'Lattice OS blog',
    title: 'Field', accent: 'notes',
    copy: 'How does Weaver remember a detail or choose a model? Our engineers share what they tried and what they learned.',
    links: [['#posts', 'Browse posts'], ['/en/blog/feed', 'RSS feed']],
  },
  privacy: {
    label: 'Lattice OS',
    title: 'Privacy', accent: 'policy',
    copy: 'See what information we collect, how long we keep it and how to make a request about your data.',
    links: [['#policy-1', 'Read the policy'], ['#policy-3', 'Retention'], ['#policy-5', 'Your rights']],
  },
  telegram: {
    label: 'Bot offline',
    title: 'Weaver on', accent: 'Telegram',
    copy: 'Weaver can’t reply on Telegram right now. If you’ve already messaged the bot, please send your question again through Support.',
    links: [['/en/support#message', 'Contact support'], ['/en/docs', 'Read the guides']],
  },
  linkedin: {
    label: 'Founder & lead engineer',
    title: 'Meet', accent: 'Joshua',
    copy: 'Joshua-Jair E. Mohammed founded Lattice OS. His field notes follow the questions behind Weaver, from how it recalls a detail to how it checks an answer.',
    links: [[FOUNDER_LINKEDIN_URL, 'Joshua on LinkedIn'], ['#notes', 'Read the notes']],
  },
  slack: {
    label: 'Slack integration',
    title: 'Weaver in', accent: 'Slack',
    copy: 'What should bring Weaver into a thread? Try a team conversation, then review what the Slack app can access before you connect it.',
    links: [['#features', 'Try the example'], ['#access', 'Review access']],
  },
  support: {
    label: 'Weaver & Lattice OS support',
    title: 'How can we', accent: 'help?',
    copy: 'Find a guide, troubleshoot a problem or tell us what went wrong. Include the steps you took so we can follow along.',
    links: [['#message', 'Send a message'], ['#guides', 'Find a guide'], ['#report', 'Bug checklist']],
  },
};

export function PageIntro({ children, updated }: { children: ReactNode; updated?: string }) {
  const preview = useContext(PreviewContext);
  if (!preview || preview.page === 'docs' || preview.page === 'models' || preview.page === 'explore') return <>{children}</>;
  const { page } = preview;
  const { title, accent, copy, label, links } = intros[page];
  return (
    <section className="wv-hero" aria-labelledby="page-title">
      <div className="wv-stage">
        <div className="wv-copy">
          <div className="wv-kicker">{label}</div>
          <h1 id="page-title">{title} <em>{accent}</em></h1>
          <p>{copy}</p>
          {updated && <p className="wv-date">Last updated {updated}</p>}
          <div className="wv-actions">
            {page === 'downloads' && <InstallButton className="wv-primary">Install <ArrowRight size={17} /></InstallButton>}
            {links.map(([href, text], index) => {
              const primary = page !== 'downloads' && index === 0;
              if (href.startsWith('https://')) return (
                <a key={href} href={href} className={primary ? 'wv-primary' : undefined} target="_blank" rel="noreferrer">
                  {text} <ArrowUpRight size={17} aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span>
                </a>
              );
              if (href.startsWith('#')) return (
                <a key={href} href={href} className={primary ? 'wv-primary' : undefined}>
                  {text} <ArrowDown size={16} aria-hidden="true" />
                </a>
              );
              return (
                <a key={href} href={href} className={primary ? 'wv-primary' : undefined}>
                  {text} <ArrowRight size={16} aria-hidden="true" />
                </a>
              );
            })}
          </div>
        </div>
        <ThreadFigure />
      </div>
    </section>
  );
}

export function ThreadFigure() {
  const preview = useContext(PreviewContext);
  if (!preview) return null;
  const { page, palette: [tone, choose] } = preview;
  return (
    <div className="wv-illustration">
      <ThreadArt key={page} page={page} />
      <div className="wv-palette" role="group" aria-label="Thread color for this tab">
        {tones.map(name => (
          <button key={name} type="button" title={name} aria-label={name} aria-pressed={tone === name}
            data-tone={name} onClick={() => choose(name)}>
            <span>{tone === name && <Check size={12} strokeWidth={3} aria-hidden="true" />}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function BlogUpdates({ children }: { children: ReactNode }) {
  const preview = useContext(PreviewContext);
  if (preview?.page !== 'blog') return <>{children}</>;
  return (
    <aside className="wv-updates">
      <div>
        <h2>Follow the blog</h2>
        <p>Add our RSS feed to your reader to get new posts as they’re published.</p>
      </div>
      <a href="/en/blog/feed" className="wv-primary">Open RSS feed <ArrowRight size={16} aria-hidden="true" /></a>
    </aside>
  );
}
