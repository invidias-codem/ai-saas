'use client';

import { useState } from 'react';
import { Check, ChevronDown, Moon, Orbit, Star } from 'lucide-react';
import { Signature } from '@/components/marketing/weaver/identity';
import { StarPoster } from '@/components/marketing/weaver/StarPoster';
import { eventDetails, type ExploreFeature, type Venue } from './explore-config';
import s from './tour.module.css';

type Sample = { venue: Venue };

function Conversation({ venue }: Sample) {
  const [short, setShort] = useState(false);
  const event = eventDetails(venue);
  return (
    <div className={s.chat}>
      <p className={s.prompt}>Invite my neighbors to go stargazing {event.place} this Friday at 9 PM.</p>
      <div className={s.author}><Signature />Weaver</div>
      <p aria-live="polite" aria-atomic="true">{short ? event.short : event.invitation}</p>
      <button type="button" className={s.edit} onClick={() => setShort(!short)}>
        {short ? 'Show the full draft' : 'Make it shorter'}
      </button>
    </div>
  );
}

function Memory({ venue }: Sample) {
  const [index, setIndex] = useState(0);
  const event = eventDetails(venue);
  const facts = [
    { label: 'Place', value: event.title, source: 'You chose the ' + venue + ' as the meeting spot.' },
    { label: 'Time', value: event.time, source: 'The invitation sets the time. Moving the meetup leaves it unchanged.' },
    { label: 'Bring', value: event.gear, source: 'The long draft suggests these items. They’re optional.' },
  ];
  const fact = facts[index];
  return (
    <div className={s.memory}>
      <div className={s.author}><Signature />Stargazing night</div>
      <svg className={s.branches} viewBox="0 0 300 52" preserveAspectRatio="none" aria-hidden="true">
        {facts.map((entry, i) => (
          <path key={entry.label} d={`M150 0 C150 26 ${50 + 100*i} 20 ${50 + 100*i} 52`}
            opacity={i === index ? 1 : .25} vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
      <div className={s.options} role="group" aria-label="Inspect a detail">
        {facts.map((entry, i) => (
          <button type="button" key={entry.label} aria-pressed={i === index} onClick={() => setIndex(i)}>{entry.label}</button>
        ))}
      </div>
      <div className={s.fact} aria-live="polite" aria-atomic="true">
        <h2>{fact.value}</h2>
        <p>{fact.source}</p>
      </div>
    </div>
  );
}

function Media({ venue }: Sample) {
  const [mode, setMode] = useState('Poster');
  const event = eventDetails(venue);
  return (
    <div>
      <div className={s.options} role="group" aria-label="Choose a format">
        {['Poster', 'Music brief', 'Video brief'].map(name => (
          <button key={name} type="button" aria-pressed={mode === name} onClick={() => setMode(name)}>{name}</button>
        ))}
      </div>
      <div className={s.format} aria-live="polite">
        {mode === 'Poster' ? <StarPoster venue={venue} className={s.poster} /> : (
          <div className={s.brief}>
            <span>{mode} · Sample prompt</span>
            {mode === 'Music brief' ?
              <p>Set the mood for a small gathering {event.place}. Keep the sound spacious and quiet enough for neighbors to talk while the stars come out.</p> :
              <p>Open {event.place} at dusk. Tilt up from a paper star map to Saturn and its rings. End on the invitation for Friday at 9 PM.</p>}
          </div>
        )}
      </div>
    </div>
  );
}

const objects = [
  { name: 'Moon', Icon: Moon },
  { name: 'Saturn', Icon: Orbit },
  { name: 'Vega', Icon: Star },
];

function Journal({ venue }: Sample) {
  const [seen, setSeen] = useState<string[]>(['Moon']);
  return (
    <div className={s.journal}>
      <div><h2>Sky journal</h2><span aria-live="polite">{seen.length} of {objects.length} spotted</span></div>
      <p>Mark what you can see from the {venue}.</p>
      {objects.map(({ name, Icon }) => {
        const marked = seen.includes(name);
        return (
          <button key={name} type="button" aria-pressed={marked}
            onClick={() => setSeen(marked ? seen.filter(item => item !== name) : [...seen, name])}>
            <Icon size={21} strokeWidth={1.6} aria-hidden="true" />{name}
            <span>{marked && <Check size={16} aria-hidden="true" />}</span>
          </button>
        );
      })}
      <details>
        <summary>See the counter code <ChevronDown size={16} aria-hidden="true" /></summary>
        <pre><code>{'const count = seen.length;\nconst total = objects.length;\nreturn count + " of " + total + " spotted";'}</code></pre>
      </details>
    </div>
  );
}

function Activity({ venue }: Sample) {
  const event = eventDetails(venue);
  const steps = [
    ['Request', 'Write an invitation', 'The request asks for a draft. It gives no instructions to post it or contact neighbors.'],
    ['Context', event.title + ' · Friday at 9 PM', 'The selected venue and the original time are included. The sighting checklist is unrelated to this request.'],
    ['Result', 'Draft only', event.short],
  ];
  return (
    <div className={s.log}>
      <p>Illustrative trace · No live metrics</p>
      {steps.map(([label, title, detail], index) => (
        <details key={label} open={index === 1}>
          <summary>
            <span><small>0{index + 1} · {label}</small>{title}</span>
            <ChevronDown size={18} aria-hidden="true" />
          </summary>
          <p>{detail}</p>
        </details>
      ))}
    </div>
  );
}

const views = { conversation: Conversation, memory: Memory, media: Media, code: Journal, telemetry: Activity };

export function ExploreDemo({ feature, venue }: Sample & { feature: ExploreFeature }) {
  const View = views[feature.slug];
  return <View venue={venue} />;
}
