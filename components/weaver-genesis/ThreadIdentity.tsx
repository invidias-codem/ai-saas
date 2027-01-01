'use client';

import { useAuth } from '@clerk/nextjs';
import { History, X } from 'lucide-react';
import type { Pricing } from '@/lib/ucol/routing/adaptiveGeneration';
import { createContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { defaults, readSnapshot, storageKey } from './model';
import { appearanceKeys } from './appearance';
import { AppearanceButton, ChatAppearance } from './ChatAppearance';
import { mountPulse } from './renderer';

const subscribe = () => () => {};
const client = () => true;
const server = () => false;

type ReviewPricing = Pricing | 'unavailable' | null;
export const GenerationPricing = createContext<ReviewPricing>(null);

export function ThreadBoundary({ owner, organization, conversation, home, children, pricing = null }: {
  pricing?: ReviewPricing;
  owner: string;
  organization: string | null;
  conversation: string;
  home: string;
  children: ReactNode;
}) {
  const { isLoaded, userId, orgId } = useAuth();
  const hydrated = useSyncExternalStore(subscribe, client, server);
  if (!hydrated || !isLoaded) return <p role="status">Opening conversation…</p>;
  if (owner !== userId || (orgId ?? null) !== organization) {
    return <a href={home}>Return to Weaver</a>;
  }
  const keys = appearanceKeys(owner, organization, conversation);
  return (
    <GenerationPricing.Provider value={pricing}>
      <ChatAppearance key={keys.chat} keys={keys}>{children}</ChatAppearance>
    </GenerationPricing.Provider>
  );
}

export function ThreadIdentity({ home, busy, responding, error }: {
  home: string;
  busy: boolean;
  responding: boolean;
  error: boolean;
}) {
  const { userId, orgId } = useAuth();
  const [settings] = useState(() => userId ? readSnapshot(storageKey(userId, orgId)).data.settings : defaults);
  const canvas = useRef<HTMLCanvasElement>(null);
  const status = error ? 'Needs attention' : busy ? responding ? 'Responding' : 'Working' : 'Ready';

  useEffect(() => {
    const pulse = mountPulse(canvas.current!, {
      ...settings,
      speed: busy ? 100 : settings.speed,
      hue: error ? 16 : settings.hue,
    });
    return () => pulse?.destroy();
  }, [settings, busy, error]);

  return (
    <div className="thread-identity">
      <a href={home + '#workspace'} aria-label="Return to notes"><X size={20} /></a>
      <canvas ref={canvas} aria-hidden />
      <div>
        <h1>{settings.name}</h1>
        <span role="status">{status}</span>
      </div>
      <a href={home + '#history'} aria-label="Recent conversations"><History size={20} /></a>
      <AppearanceButton />
    </div>
  );
}
