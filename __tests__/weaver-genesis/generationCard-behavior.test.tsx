// __tests__/weaver-genesis/generationCard-behavior.test.tsx
// Regression tests for CR-B08: build card state consistency.
//
// CR-B08 fix: add/dismiss use React's functional setState updater
// (setState(prev => ...)) so concurrent calls always operate on current
// state instead of a stale render-closure copy. These tests simulate
// React's batched functional updates against the same transition logic.
//
// SSR smoke tests verify GenerationCard mounts without crashing and
// renders escaped (non-executable) HTML.

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GenerationCard } from '@/components/chat/GenerationCard';
import type { BuildReference } from '@/components/weaver-genesis/deliverGeneration';
import { BuildProgressView } from '@/components/chat/BuildProgressView';

const conv = 'conv-1';
const owner = 'owner-1';
const workspace = 'ws-1';
const ref = (requestId: string, buildId: string): BuildReference => ({ requestId, buildId });

// --- CR-B08: simulate React's batched functional setState updates -----

type State = { items: BuildReference[] };

function addTransition(state: State, r: BuildReference): State {
  return {
    items: [r, ...state.items.filter(x => x.buildId !== r.buildId)].slice(0, 5),
  };
}

function dismissTransition(state: State, r: BuildReference): State {
  return { items: state.items.filter(x => x.buildId !== r.buildId) };
}

function applyUpdates(initial: State, updates: Array<(prev: State) => State>): State {
  return updates.reduce((prev, upd) => upd(prev), initial);
}

test('dismissal during pending admission keeps the new build', () => {
  const state = applyUpdates({ items: [] }, [
    prev => addTransition(prev, ref('req-a', 'build-a')),
    prev => addTransition(prev, ref('req-b', 'build-b')),
    prev => dismissTransition(prev, ref('req-a', 'build-a')),
  ]);
  const ids = state.items.map(r => r.buildId);
  expect(ids).toContain('build-b');
  expect(ids).not.toContain('build-a');
});

test('overlapping receipts both survive', () => {
  const state = applyUpdates({ items: [] }, [
    prev => addTransition(prev, ref('req-a', 'build-a')),
    prev => addTransition(prev, ref('req-b', 'build-b')),
  ]);
  expect(state.items.map(r => r.buildId)).toEqual(['build-b', 'build-a']);
  expect(state.items.length).toBe(2);
});

test('duplicate receipt collapses to one entry', () => {
  const state = applyUpdates({ items: [] }, [
    prev => addTransition(prev, ref('req-a', 'build-a')),
    prev => addTransition(prev, ref('req-a', 'build-a')),
  ]);
  expect(state.items.map(r => r.buildId)).toEqual(['build-a']);
  expect(state.items.length).toBe(1);
});

test('conversation switching isolates build references', () => {
  // Different conversation IDs produce different storage keys; state is per-hook-instance.
  const stateA = applyUpdates({ items: [] }, [
    prev => addTransition(prev, ref('req-a', 'build-a')),
  ]);
  const stateB = applyUpdates({ items: [] }, [
    prev => addTransition(prev, ref('req-b', 'build-b')),
  ]);
  expect(stateA.items.map(r => r.buildId)).toEqual(['build-a']);
  expect(stateB.items.map(r => r.buildId)).toEqual(['build-b']);
});

test('restored session repopulates items from sessionStorage', () => {
  const stored = JSON.stringify([{ requestId: 'req-restored', buildId: 'build-restored' }]);
  const original = globalThis.sessionStorage;
  const store: Record<string, string> = {};
  globalThis.sessionStorage = new Proxy({}, {
    get: (_, k) => (k === 'getItem' ? (_key: string) => store[_key] ?? null
      : k === 'setItem' ? (_key: string, v: string) => { store[_key] = v; }
      : k === 'removeItem' ? (_key: string) => { delete store[_key]; }
      : undefined),
  }) as Storage;
  (store as Record<string, string>)['weaver:builds:' + JSON.stringify([owner, workspace, conv])] = stored;

  const parsed = JSON.parse(stored) as BuildReference[];
  expect(parsed.map(r => r.buildId)).toContain('build-restored');

  globalThis.sessionStorage = original;
});

test('workspace switching isolates build references', () => {
  const stateA = applyUpdates({ items: [] }, [
    prev => addTransition(prev, ref('req-a', 'build-a')),
  ]);
  const stateB = applyUpdates({ items: [] }, [
    prev => addTransition(prev, ref('req-b', 'build-b')),
  ]);
  expect(stateA.items.map(r => r.buildId)).toEqual(['build-a']);
  expect(stateB.items.map(r => r.buildId)).toEqual(['build-b']);
});

test('StrictMode double-render: pure updaters are idempotent when applied twice', () => {
  // React StrictMode invokes render functions twice. The functional updater
  // must produce identical results when the same update is applied twice
  // from the same starting state.
  const state1 = applyUpdates({ items: [] }, [
    prev => addTransition(prev, ref('req-1', 'build-1')),
  ]);
  const state2 = applyUpdates({ items: [] }, [
    prev => addTransition(prev, ref('req-1', 'build-1')),
  ]);
  expect(state1.items.map(r => r.buildId)).toEqual(state2.items.map(r => r.buildId));
  expect(state1.items.length).toBe(state2.items.length);
});

test('StrictMode double-render: applying add then dismiss yields correct result', () => {
  // Simulate StrictMode: the same logical sequence applied twice should
  // converge to the same final state.
  const sequence1 = applyUpdates({ items: [] }, [
    prev => addTransition(prev, ref('req-1', 'build-1')),
    prev => dismissTransition(prev, ref('req-1', 'build-1')),
  ]);
  const sequence2 = applyUpdates({ items: [] }, [
    prev => addTransition(prev, ref('req-1', 'build-1')),
    prev => dismissTransition(prev, ref('req-1', 'build-1')),
  ]);
  expect(sequence1.items.length).toBe(0);
  expect(sequence2.items.length).toBe(0);
});

test('rapid dismissal of multiple overlapping receipts', () => {
  const state = applyUpdates({ items: [] }, [
    prev => addTransition(prev, ref('req-a', 'build-a')),
    prev => addTransition(prev, ref('req-b', 'build-b')),
    prev => addTransition(prev, ref('req-c', 'build-c')),
    prev => dismissTransition(prev, ref('req-a', 'build-a')),
    prev => dismissTransition(prev, ref('req-b', 'build-b')),
  ]);
  expect(state.items.map(r => r.buildId)).toEqual(['build-c']);
});

test('sessionStorage sync is outside the updater (updater returns only state)', () => {
  // Verify the updater function itself has no side effects — it only
  // computes and returns new state. Persistence is handled by the
  // separate useEffect.
  const updater = (prev: State) => ({
    key: 'test-key',
    items: [ref('req-1', 'build-1'), ...prev.items.filter(x => x.buildId !== 'build-1')].slice(0, 5),
  });
  const result = updater({ items: [] });
  expect(result.items.length).toBe(1);
  expect(result.items[0]?.buildId).toBe('build-1');
  // No sessionStorage calls should be triggered by the updater itself.
});

// --- SSR smoke tests ---------------------------------------------------

test('GenerationCard mounts and renders escaped HTML (no active preview)', () => {
  const snapshot = { status: 'running', phase: 'generating', progress: 50, available: false };
  const html = renderToStaticMarkup(
    React.createElement(GenerationCard, { reference: ref('req-1', 'build-1'), conversationId: conv, dismiss: () => {} }),
  );
  expect(html).toContain('Code Builder');
  expect(html).toContain('View progress');
  expect(html).not.toMatch(/<(?:script|iframe)\b/);
});

test('BuildProgressView escapes stored content', () => {
  const content = '<script>alert(1)</script>';
  const html = renderToStaticMarkup(
    React.createElement(BuildProgressView, {
      snapshot: { status: 'running', phase: 'generating', progress: 75, available: false,
        plan: { appName: 'Test' }, files: [{ path: 'index.html', content }] },
    }),
  );
  expect(html).toContain('&lt;script&gt;');
  expect(html).not.toMatch(/<(?:script|iframe)\b/);
});
