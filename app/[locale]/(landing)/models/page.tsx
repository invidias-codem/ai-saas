import type { Metadata } from 'next';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { ArrowDown, ArrowRight, Plus } from 'lucide-react';
import { ThreadFigure } from '@/components/marketing/weaver/PublicFrame';
import { EvidenceDemo } from './EvidenceDemo';
import s from './models.module.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Landing.models');
  const title = t('title') + ' · Research at Lattice OS';
  const description = t('description');
  const images = ['/weaver/dusk.webp'];
  return {
    title, description,
    keywords: ['Weaver Models', 'Lattice OS', 'language model research'],
    alternates: { canonical: '/en/models' },
    openGraph: { title, description, images, type: 'website', url: '/en/models', siteName: 'Lattice OS' },
    twitter: { title, description, images, card: 'summary_large_image' },
  };
}

const studies = [
  {
    name: 'Micro', status: 'Experimental',
    question: 'Can a tiny model pick out a time, place and intent from a short note?',
    test: 'Give it unfamiliar notes, including some with no time or location. Count missed details and invented ones. Record the device, memory use and response time.',
  },
  {
    name: 'Nano', status: 'Proposed · Mobile',
    question: 'Can a phone-sized model write a useful reminder without turning a possibility into a promise?',
    test: 'Compare drafts against the original notes on named phones. Check for changes in meaning and measure battery use and latency. Test offline operation separately.',
  },
  {
    name: 'Core', status: 'Proposed · Desktop',
    question: 'Can a desktop model spot a conflict between two notes and show you both sources?',
    test: 'Give it conflicting dates, stale notes and documents outside the workspace. Check each citation and verify that private material stays out of the answer.',
  },
  {
    name: 'Frontier', status: 'Long-term research',
    question: 'Can a model weigh competing explanations and choose the most useful next question?',
    test: 'Compare against a named baseline on the same tasks and budget. Record the errors, cost and uncertainty alongside successful answers.',
  },
];

export default async function ModelsPage() {
  const t = await getTranslations('Landing.models');
  return (
    <main className={s.page}>
      <section className="wv-hero" aria-labelledby="page-title">
        <div className="wv-stage">
          <div className="wv-copy">
            <div className="wv-kicker">{t('status')}</div>
            <h1 id="page-title">Weaver <em>Models</em></h1>
            <p>{t('question')} We’re starting with a simple test. Can a model tell a confirmed plan from a possibility?</p>
            <div className="wv-actions">
              <a href="#experiment" className="wv-primary">Try the example <ArrowDown size={16} aria-hidden="true" /></a>
              <a href="#family">Explore the research <ArrowDown size={16} aria-hidden="true" /></a>
            </div>
          </div>
          <ThreadFigure />
        </div>
      </section>
      <aside className={s.today}>
        <div>
          <h2>What powers Weaver today?</h2>
          <p>Lattice OS connects Weaver to existing models and tools. The models below are research projects. They aren’t available to select in Studio.</p>
        </div>
        <Link href="/en/dashboard" prefetch={false}>Open Weaver Studio <ArrowRight size={16} aria-hidden="true" /></Link>
      </aside>
      <section className={s.section} id="experiment" aria-labelledby="experiment-title">
        <span className="wv-kicker">Illustration · No message sent</span>
        <h2 id="experiment-title">One fact changes <em>the plan.</em></h2>
        <p>Try changing the venue from tentative to confirmed. Both drafts are written examples. No model runs here.</p>
        <EvidenceDemo />
      </section>
      <section className={s.section} id="family" aria-labelledby="family-title">
        <span className="wv-kicker">Research roadmap</span>
        <h2 id="family-title">The questions behind <em>each model.</em></h2>
        <p>These are working names. Open a question to see how we’d test it and where it could go wrong.</p>
        <div className={s.studies}>
          {studies.map(({ name, status, question, test }) => (
            <details key={name}>
              <summary>
                <span className={s.name}><small>{status}</small>Weaver {name}</span>
                <span>{question}</span>
                <Plus size={21} aria-hidden="true" />
              </summary>
              <p><strong>How we’d test it</strong>{test}</p>
            </details>
          ))}
        </div>
      </section>
      <section className={s.beyond} aria-labelledby="beyond-title">
        <span className="wv-kicker">Beyond · Open question</span>
        <h2 id="beyond-title">When is it worth <em>changing your mind?</em></h2>
        <p>A useful answer might be the one that points out a missing detail. We want to study when that pause helps someone ask a better question, check a source or make a different decision.</p>
        <Link href="/en/blog">Read the field notes <ArrowRight size={16} aria-hidden="true" /></Link>
      </section>
    </main>
  );
}
