'use client';

import { useCallback, useState } from 'react';

import '@/components/weaver-mobile/wex-mobile.css';
import { useReducedMotion, useStandalone, useOnline, useViewportHeight } from './use-wex-mobile';
import { GenesisDiscover } from './genesis-discover';
import { WexMobileNav } from './wex-mobile-nav';

/**
 * WexMobileShell — mobile PWA shell for WEX-PWA-01 Track A A4.
 *
 * Primary navigation: Discover, Studio, Workspace, Profile.
 * Handles iPhone safe-area insets (CSS env()), dynamic viewport height
 * (--wex-dvh via JS), installed standalone mode, reduced motion, online/offline.
 */
export interface WexMobileShellProps {}

export function WexMobileShell() {
  const dvh = useViewportHeight();
  const standalone = useStandalone();
  const reducedMotion = useReducedMotion();
  const online = useOnline();

  const [view, setView] = useState<'discover' | 'studio' | 'workspace' | 'profile'>(
    'discover'
  );

  const onSelect = useCallback((key: string) => {
    setView((v) =>
      ['discover', 'studio', 'workspace', 'profile'].includes(key)
        ? (key as 'discover' | 'studio' | 'workspace' | 'profile')
        : v
    );
  }, []);

  const onOpenStudio = useCallback(() => setView('studio'), []);

  return (
    <div
      className="wex-shell wex-safe-top wex-safe-bottom wex-safe-left wex-safe-right"
      style={{ '--wex-dvh': dvh } as React.CSSProperties}
    >
      {!online && (
        <div className="wex-offline-banner" role="status" aria-live="polite">
          Offline — local interaction only. Actions queue until reconnect.
        </div>
      )}
      <WexMobileNav active={view} onSelect={onSelect} />
      <main className="wex-main" id="wex-main-content">
        {view === 'discover' && (
          <GenesisDiscover
            reducedMotion={reducedMotion}
            standalone={standalone}
            online={online}
            onOpenStudio={onOpenStudio}
          />
        )}
        {view === 'studio' && <WexView name="Studio" />}
        {view === 'workspace' && <WexView name="Workspace" />}
        {view === 'profile' && <WexView name="Profile" />}
      </main>
    </div>
  );
}

/**
 * WexView — non-Discover navigation targets (placeholders).
 * Kept minimal: screen-reader labelled, no inference, no native APIs.
 */
function WexView({ name }: { name: string }) {
  return (
    <section
      className="wex-discover"
      aria-label={`${name} — navigation target (not part of Genesis Discover scope)`}
    >
      <div className="wex-entry">
        <div className="wex-entry-title">{name}</div>
        <div className="wex-entry-note">
          {name} surface. No qualified intelligence capability is invoked here;
          no inference calls are made. Vision and speech remain unavailable
          until independently qualified.
        </div>
      </div>
    </section>
  );
}
