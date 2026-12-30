'use client';

import { useState } from 'react';
import { Signature } from '@/components/marketing/weaver/identity';
import s from './slack.module.css';

const scenarios = [
  {
    label: 'Mention',
    message: 'I used @Weaver to plan our last stargazing night.',
    outcome: 'Stay quiet',
    reason: 'A name in a message isn’t an invitation to reply.',
  },
  {
    label: 'Question',
    message: '@Weaver, can you summarize the plan for Friday?',
    outcome: 'Draft a reply',
    reason: 'We’re meeting in the courtyard at 9 PM. The library is a possible backup if it rains.',
  },
  {
    label: 'Action',
    message: '@Weaver, send an invite to the whole team.',
    outcome: 'Ask before sending',
    reason: 'Who should receive the invite, and which location should I use? I’ll show you the invitation for approval first.',
  },
];

export function Invitation() {
  const [choice, setChoice] = useState(1);
  const { message, outcome, reason } = scenarios[choice];
  return (
    <div className={s.thread}>
      <div className={s.options} role="group" aria-label="Choose a sample message">
        {scenarios.map(({ label }, i) => (
          <button key={label} type="button" aria-pressed={i === choice} onClick={() => setChoice(i)}>{label}</button>
        ))}
      </div>
      <div className={s.room}>
        <span># stargazing</span>
        <p><strong>Sam</strong>Friday at 9 PM in the courtyard. We might be able to use the library if it rains.</p>
      </div>
      <div aria-live="polite" aria-atomic="true">
        <p><strong>You</strong>{message}</p>
        <div className={s.outcome} data-joined={choice === 1}>
          <Signature />
          <p><strong>{outcome}</strong>{reason}</p>
        </div>
      </div>
      <small>Illustration only · No Slack messages are sent.</small>
    </div>
  );
}
