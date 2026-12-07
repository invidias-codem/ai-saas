'use client';

import Link from 'next/link';
import { useTheme } from '@/hooks/use-theme';
import { Moon, Sun } from 'lucide-react';

export function HomeNav() {
  const { toggleTheme, isDark } = useTheme();
  return (
    <header className="wex-nav" aria-label="Homepage navigation">
      <a href="#main" className="wex-skip">
        Skip to content
      </a>
      <div className="wex-nav-inner">
        <Link href="/en/" className="wex-logo" aria-label="Lattice OS home">
          Lattice OS
        </Link>
        <nav className="wex-links">
          <Link href="/en/#discovery">Discovery</Link>
          <Link href="/en/#tiers">Free vs premium</Link>
          <Link href="/en/settings">Personalize Weaver</Link>
        </nav>
        <div className="wex-actions">
          <button
            type="button"
            className="wex-button wex-button--icon wex-button--ghost wex-focus"
            onClick={toggleTheme}
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {isDark ? <Sun size={16} /> : <Moon size={16} />}
            <span className="wex-visually-hidden">
              {isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            </span>
          </button>
          <Link
            href="/en/auth/sign-in"
            className="wex-button wex-button--ghost wex-focus"
          >
            <span>Sign in</span>
          </Link>
          <Link
            href="/en/auth/sign-up"
            className="wex-button wex-button--primary wex-focus"
          >
            <span>Create account</span>
          </Link>
        </div>
      </div>
    </header>
  );
}
