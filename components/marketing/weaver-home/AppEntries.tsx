'use client';

import Link from 'next/link';

const APP_ENTRIES = [
  {
    label: 'Dashboard',
    href: '/en/dashboard',
    desc: 'Conversations, memory, workspaces — sign in required',
  },
  {
    label: 'Settings',
    href: '/en/settings',
    desc: 'Account, workspaces, personalization entry — sign in required',
  },
  {
    label: 'Onboarding',
    href: '/en/onboarding',
    desc: 'Get started with Lattice OS',
  },
  {
    label: 'Workspaces',
    href: '/en/workspaces',
    desc: 'Personal + shared workspaces — sign in required',
  },
  {
    label: 'Weaver Studio',
    href: '/weaver/studio',
    desc: 'Free companion personalization — pulse, expression, sound. No sign in required.',
  },
] as const;

export function AppEntries() {
  return (
    <section className="wex-section--tight" id="entries" aria-labelledby="entries-title">
      <div className="wex-eyebrow">Professional application entry points</div>
      <h2 id="entries-title">Open Lattice OS</h2>
      <ul className="wex-entries-list">
        {APP_ENTRIES.map((entry) => (
          <li key={entry.label}>
            <a href={entry.href} className="wex-entry wex-focus">
              <span>{entry.label}</span>
              <span className="wex-entry-desc">{entry.desc}</span>
              <span aria-hidden="true">&#8594;</span>
            </a>
          </li>
        ))}
        <li>
          <span className="wex-entry wex-entry--locked wex-focus">
            <span>Code Builder</span>
            <span className="wex-entry-desc">
              Agent Pro+ — gated/locked, not available on this tier
            </span>
            <span className="wex-badge">Locked</span>
          </span>
        </li>
      </ul>
    </section>
  );
}
