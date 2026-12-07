'use client';

import { useCallback } from 'react';

/**
 * Primary navigation for the mobile PWA shell: Discover, Studio, Workspace, Profile.
 * Client-side view switching keeps the PWA in a single route (SPA-like shell)
 * while reflecting the active section in ARIA and highlighting.
 */
export interface WexMobileNavProps {
  active: string;
  onSelect: (key: string) => void;
  className?: string;
}

const NAV: { key: string; label: string; aria: string }[] = [
  {
    key: 'discover',
    label: 'Discover',
    aria: 'Discover — Genesis pulse expression, Explore, Sense, Play, Reframe',
  },
  {
    key: 'studio',
    label: 'Studio',
    aria: 'Studio — personalization controls (free entry point)',
  },
  {
    key: 'workspace',
    label: 'Workspace',
    aria: 'Workspace — your conversations and memory (local interaction status)',
  },
  {
    key: 'profile',
    label: 'Profile',
    aria: 'Profile — account and entitlements',
  },
];

export function WexMobileNav({
  active,
  onSelect,
  className,
}: WexMobileNavProps) {
  const handleSelect = useCallback(
    (key: string) => {
      onSelect(key);
    },
    [onSelect]
  );

  return (
    <nav
      className={['wex-nav', className].filter(Boolean).join(' ')}
      aria-label="Primary navigation"
    >
      <div className="wex-nav-scroller" role="navigation">
        {NAV.map((item) => {
          const isActive = active === item.key;
          return (
            <button
              key={item.key}
              type="button"
              className={[
                'wex-nav-item wex-touch wex-focus-visible',
                isActive ? 'wex-nav-item--active' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              aria-current={isActive ? 'page' : undefined}
              aria-label={item.aria}
              onClick={() => handleSelect(item.key)}
            >
              <span className="wex-nav-item-label">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
