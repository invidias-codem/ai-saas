'use client';

import { Lock } from 'lucide-react';

export function TierSplit() {
  return (
    <section className="wex-tier" id="tiers" aria-labelledby="tier-title">
      <div className="wex-eyebrow">Free vs premium</div>
      <h2 id="tier-title">What each tier includes</h2>
      <p className="wex-note wex-tier-intro">
        Same pulse, same geometry. Tier distinction is an entitlement badge +
        a server-side plan check — never a palette split.
      </p>
      <div className="wex-tier-grid">
        <article className="wex-card wex-card--free">
          <h3>Free</h3>
          <ul className="wex-list">
            <li>Weaver pulse identity + direct discovery</li>
            <li>Personalization entry point (theme + pulse intent)</li>
            <li>Workspace access + account settings</li>
            <li>Sovereign local-first identity — your memory, your keys</li>
          </ul>
        </article>
        <article className="wex-card wex-card--premium">
          <div className="wex-card-head">
            <h3>Premium</h3>
            <span className="wex-badge">Entitlement gated</span>
          </div>
          <ul className="wex-list">
            <li>Qualified conversation (plan + credits)</li>
            <li>Document uploads + deep-dive preview</li>
            <li>Credit packs for top-up</li>
          </ul>
        </article>
      </div>
      <div className="wex-code-builder">
        <div className="wex-code-builder-head">
          <h3>Code Builder</h3>
          <div>
            <span className="wex-badge">Agent Pro+</span>
            <span className="wex-badge">G5 plan check — server-side</span>
          </div>
        </div>
        <p className="wex-note wex-code-builder-desc">
          Agentic build tooling is Agent Pro+ only. Commercial entitlement
          (G5) is not enforced on the Code Builder routes yet, so Code Builder
          is intentionally shown as locked below — not available on this tier,
          and not unlockable from this client.
        </p>
        <button
          type="button"
          className="wex-button wex-button--locked wex-focus"
          disabled
          aria-label="Code Builder — locked, Agent Pro+ entitlement required"
        >
          <Lock className="wex-lock-icon" size={16} strokeWidth={1.8} />
          Code Builder — locked
        </button>
        <p className="wex-note wex-code-builder-note">
          Entitlement is verified server-side (requirePlan / G5). No client
          action can elevate your plan. Sign in to check your plan.
        </p>
      </div>
    </section>
  );
}
