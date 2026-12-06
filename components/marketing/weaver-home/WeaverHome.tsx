'use client';

import { useCallback } from 'react';
import Link from 'next/link';
import { AppEntries } from './AppEntries';
import { DiscoveryEcho } from './DiscoveryEcho';
import { HomeNav } from './HomeNav';
import { PulseSignature } from './PulseSignature';
import { SovereignNote } from './SovereignNote';
import { TierSplit } from './TierSplit';

export function WeaverHome() {
  const scrollToDiscovery = useCallback(() => {
    const el = document.getElementById('discovery');
    if (!el) return;
    el.scrollIntoView({
      behavior:
        typeof matchMedia !== 'undefined' &&
        matchMedia('(prefers-reduced-motion: reduce)').matches
          ? 'auto'
          : 'smooth',
    });
  }, []);

  return (
    <div className="wex-page">
      <HomeNav />
      <main id="main">
        <section className="wex-section wex-hero" aria-labelledby="hero-title">
          <div className="wex-container">
            <div className="wex-hero-grid">
              <div className="wex-hero-copy">
                <div className="wex-eyebrow">Lattice OS &middot; Weaver companion</div>
                <h1 id="hero-title">Weaver begins as a pulse.</h1>
                <p className="wex-lead">
                  An interactive companion for Lattice OS, a professional
                  sovereign intelligence environment. Weaver&rsquo;s initial
                  identity is a pulse — no face, no speech, no perception.
                  Discover it directly, then personalize it in Settings. No
                  inference calls on this page.
                </p>
                <div className="wex-hero-actions">
                  <button
                    type="button"
                    className="wex-button wex-button--primary wex-focus"
                    onClick={scrollToDiscovery}
                  >
                    Discover the pulse
                  </button>
                  <Link
                    href="/en/settings"
                    className="wex-button wex-button--ghost wex-focus"
                  >
                    Personalize Weaver &rarr; Settings
                  </Link>
                  <Link
                    href="/en/auth/sign-in"
                    className="wex-button wex-button--ghost wex-focus"
                  >
                    Sign in
                  </Link>
                </div>
              </div>
              <div className="wex-hero-pulse">
                <PulseSignature
                  size="xl"
                  intent="Weaver — pulse-first identity, idle"
                />
              </div>
            </div>
          </div>
        </section>
        <DiscoveryEcho />
        <TierSplit />
        <SovereignNote />
        <AppEntries />
        <footer className="wex-footer">
          <div className="wex-container">
            <p>Lattice OS &middot; Built for sovereign intelligence.</p>
            <nav aria-label="Footer">
              <Link href="/en/privacy">Privacy</Link>{' '}
              <Link href="/en/support">Support</Link>{' '}
              <Link href="/en/docs">Documentation</Link>{' '}
              <Link href="/en/downloads">Downloads</Link>{' '}
              <Link href="/en/blog">Blog</Link>
            </nav>
            <p className="wex-note" style={{ marginTop: 16 }}>
              Weaver pulse identity — no face, no speech, no inference on this
              page.
            </p>
          </div>
        </footer>
      </main>
    </div>
  );
}
