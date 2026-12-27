'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUpRight, Brain, Check, Code2, Image as Picture, MessageSquare, Radio } from 'lucide-react';
import { ThreadFigure } from '@/components/marketing/weaver/PublicFrame';
import { StarPoster } from '@/components/marketing/weaver/StarPoster';
import { ExploreDemo } from './ExploreDemo';
import { EXPLORE_FEATURES as stops, tourUrl, type FeatureSlug, type Venue } from './explore-config';
import s from './tour.module.css';

const icons = { conversation: MessageSquare, memory: Brain, media: Picture, code: Code2, telemetry: Radio };

function VenueChoice({ venue, choose }: { venue: Venue; choose: (next: Venue) => void }) {
  return (
    <div className={s.venues} role="group" aria-label="Choose the meetup location">
      {(['courtyard', 'rooftop'] as const).map(place => (
        <button key={place} type="button" aria-pressed={place === venue} onClick={() => choose(place)}>
          {place === venue && <Check size={15} aria-hidden="true" />}
          {place === 'courtyard' ? 'Courtyard' : 'Rooftop'}
        </button>
      ))}
    </div>
  );
}

function ResearchLink() {
  return (
    <aside className={s.research}>
      <div>
        <span className="wv-kicker">Weaver Models</span>
        <h2>What if the venue is <em>still a maybe?</em></h2>
      </div>
      <Link href="/en/models#experiment">Try the evidence example <ArrowUpRight size={18} aria-hidden="true" /></Link>
    </aside>
  );
}

export function ExploreTour({ initialVenue, slug }: { initialVenue: Venue; slug?: FeatureSlug }) {
  const [venue, setVenue] = useState(initialVenue);
  const index = stops.findIndex(item => item.slug === slug);
  const current = stops[index];
  const next = stops[index + 1];
  const back = tourUrl(venue) + '#tour';

  function choose(place: Venue) {
    if (place === venue) return;
    setVenue(place);
    const url = new URL(window.location.href);
    if (place === 'rooftop') url.searchParams.set('venue', place);
    else url.searchParams.delete('venue');
    window.history.replaceState(null, '', url.href);
  }

  const venueChoice = <VenueChoice venue={venue} choose={choose} />;
  if (!current) return (
    <main>
      <section className="wv-hero" aria-labelledby="page-title">
        <div className="wv-stage">
          <div className="wv-copy">
            <div className="wv-kicker">Interactive tour</div>
            <h1 id="page-title">Explore <em>Weaver</em></h1>
            <p>Plan a night under the stars. Follow one idea from a neighborhood invitation to a working sky journal.</p>
            <div className="wv-actions">
              <Link className="wv-primary" href={tourUrl(venue, 'conversation')}>Start the tour <ArrowRight size={16} aria-hidden="true" /></Link>
              <a href="#tour">Pick an example <ArrowDown size={16} aria-hidden="true" /></a>
            </div>
          </div>
          <ThreadFigure />
        </div>
      </section>
      <section className={s.guide} id="tour" aria-labelledby="tour-title">
        <div className={s.setting}>
          <span className="wv-kicker">Friday · 9 PM</span>
          <h2 id="tour-title">Where shall we <em>meet?</em></h2>
          <p>Choose a spot and watch the poster change. Your choice follows you through all five examples.</p>
          {venueChoice}
          <span className="sr-only" aria-live="polite">The poster and five examples now use the {venue}.</span>
          <Link className={s.posterLink} href={tourUrl(venue, 'media')} aria-label={'Open the ' + venue + ' poster in the Media Studio example'}>
            <StarPoster className={s.poster} venue={venue} />
            <ArrowUpRight aria-hidden="true" size={20} />
          </Link>
        </div>
        <div className={s.directory}>
          <p>Try any example without signing in. These samples use no generation credits.</p>
          <ol>
            {stops.map((item, i) => {
              const Icon = icons[item.slug];
              return (
                <li key={item.slug}>
                  <Link href={tourUrl(venue, item.slug)}>
                    <span className={s.pin}><Icon size={20} strokeWidth={1.6} aria-hidden="true" /></span>
                    <span><small>0{i + 1} · {item.name}</small>{item.title}</span>
                    <ArrowUpRight aria-hidden="true" size={21} strokeWidth={1.6} />
                  </Link>
                </li>
              );
            })}
          </ol>
        </div>
      </section>
      <ResearchLink />
    </main>
  );

  return (
    <main className={s.scene}>
      <div className={s.wrap}>
        <nav className={s.trail} aria-label="Tour progress">
          <Link href={back}><ArrowLeft size={17} aria-hidden="true" />All examples</Link>
          <div>
            {stops.map((stop, i) => (
              <Link key={stop.slug} href={tourUrl(venue, stop.slug)} aria-label={stop.name}
                aria-current={index === i ? 'step' : undefined} title={stop.name}>0{i + 1}</Link>
            ))}
          </div>
        </nav>
        <section className={s.focus} aria-labelledby="example-title">
          <div className={s.intro}>
            <div className="wv-kicker">{current.name}</div>
            <h1 id="example-title">{current.title}</h1>
            <p>{current.description}</p>
            {venueChoice}
          </div>
          <div className={s.screen}>
            <div className={s.screenTitle} aria-live="polite" aria-atomic="true">
              <span>Sample project</span>
              <span>Friday · 9 PM · {venue === 'rooftop' ? 'Rooftop' : 'Courtyard'}</span>
            </div>
            <ExploreDemo key={current.slug} feature={current} venue={venue} />
          </div>
        </section>
        <div className={s.turn}>
          <p>These examples use sample data. Nothing is sent to a workspace.</p>
          <Link className="wv-primary" href={next ? tourUrl(venue, next.slug) : back}>
            {next ? 'Next · ' + next.name : 'Finish the tour'} <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
        <aside className={s.account}>
          <p>{current.tier === 'premium' ? 'This example is free to try. Using the workspace feature requires Premium.' : 'Ready to work on your own idea?'}</p>
          <Link href={'/en/sign-up?redirect_url=' + encodeURIComponent(current.destination)} prefetch={false}>
            Get started <ArrowUpRight size={16} aria-hidden="true" />
          </Link>
        </aside>
      </div>
    </main>
  );
}
