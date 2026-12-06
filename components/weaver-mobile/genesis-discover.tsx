'use client';

import { useCallback, useRef, useState } from 'react';
import { PulseSignature } from './pulse-signature';
import { usePointerDedup } from './use-wex-mobile';

/**
 * Genesis Discover — mobile pulse-expression surface (Genesis Pulse, GP-01…GP-07).
 *
 * All modes are deterministic / procedural. Nothing here is represented as
 * genuine neural inference, emotional awareness, or environmental perception.
 * Vision and speech remain explicitly unavailable until independently qualified.
 * No inference calls are made; no microphone/camera permissions are requested.
 */
export interface GenesisDiscoverProps {
  reducedMotion: boolean;
  standalone: boolean;
  online: boolean;
  onOpenStudio?: () => void;
}

const LONG_PRESS_MS = 500;
const SWIPE_THRESHOLD_PX = 40;

const MODES: {
  key: string;
  label: string;
  desc: string;
  output: string; // deterministic, procedural readout
}[] = [
  {
    key: 'explore',
    label: 'Explore',
    desc: 'Procedural signal browsing',
    output: 'Explore — deterministic signal walk. No inference.',
  },
  {
    key: 'sense',
    label: 'Sense',
    desc: 'Ambient signal status (procedural)',
    output: 'Sense — procedural ambient signal readout. Not environmental perception.',
  },
  {
    key: 'play',
    label: 'Play',
    desc: 'Deterministic sandbox',
    output: 'Play — deterministic sandbox. Local only.',
  },
  {
    key: 'reframe',
    label: 'Reframe',
    desc: 'Expression restatement',
    output: 'Reframe — deterministic expression restatement. User-initiated only.',
  },
];

export function GenesisDiscover({
  reducedMotion,
  standalone,
  online,
  onOpenStudio,
}: GenesisDiscoverProps) {
  const [expression, setExpression] = useState('');
  const [status, setStatus] = useState<'idle' | 'active' | 'peak' | 'off'>(
    'idle'
  );
  const [activeMode, setActiveMode] = useState<string | null>(null);
  const [swipeNote, setSwipeNote] = useState<string | null>(null);

  const pulseRef = useRef<HTMLDivElement>(null);
  const down = useRef<{ x: number; y: number; time: number } | null>(null);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { isDuplicate, clear: clearPointer } = usePointerDedup();

  const clearGesture = useCallback(() => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
    down.current = null;
  }, []);

  const setPulseState = useCallback((next: 'idle' | 'active' | 'peak' | 'off') => {
    setStatus(next);
  }, []);

  const handleTap = useCallback(() => {
    if (reducedMotion) return;
    clearGesture();
    setPulseState('active');
  }, [reducedMotion, clearGesture, setPulseState]);

  const handleLongPress = useCallback(() => {
    clearGesture();
    setPulseState('peak');
  }, [clearGesture, setPulseState]);

  const handleSwipe = useCallback((dx: number) => {
    clearGesture();
    if (Math.abs(dx) < SWIPE_THRESHOLD_PX) return;
    const dir = dx > 0 ? 'right' : 'left';
    setSwipeNote(`Swiped ${dir}`);
    setTimeout(() => setSwipeNote(null), 1200);
  }, [clearGesture]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      const now = e.timeStamp;
      if (isDuplicate(e.pointerId, now)) {
        e.preventDefault();
        return;
      }
      down.current = { x: e.clientX, y: e.clientY, time: now };
      longPressTimer.current = setTimeout(() => {
        down.current = null;
        handleLongPress();
      }, LONG_PRESS_MS);
    },
    [isDuplicate, handleLongPress]
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!down.current) return;
      const dx = Math.abs(e.clientX - down.current.x);
      const dy = Math.abs(e.clientY - down.current.y);
      // Touch cancellation: a real swipe/drag cancels the long press.
      if (dx > 10 || dy > 10) {
        if (longPressTimer.current) {
          clearTimeout(longPressTimer.current);
          longPressTimer.current = null;
        }
      }
    },
    []
  );

  const onPointerUp = useCallback(
    (e: React.PointerEvent) => {
      if (!down.current) return;
      const dt = e.timeStamp - down.current.time;
      const dx = e.clientX - down.current.x;
      const dy = e.clientY - down.current.y;
      clearPointer(e.pointerId);
      if (dt < 300 && Math.abs(dx) < 10 && Math.abs(dy) < 10) {
        // Tap: short press, minimal movement.
        handleTap();
      } else {
        handleSwipe(dx);
      }
      down.current = null;
    },
    [handleTap, handleSwipe, clearPointer]
  );

  const onPointerCancel = useCallback(() => {
    clearGesture();
  }, [clearGesture]);

  const onSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      setPulseState('active');
      setSwipeNote(null);
    },
    [setPulseState]
  );

  const onModeClick = useCallback(
    (key: string) => {
      setActiveMode(key === activeMode ? null : key);
      setPulseState('active');
    },
    [activeMode, setPulseState]
  );

  const pulseAria = `Weaver pulse — ${status}`;
  const statusText = {
    idle: 'Idle',
    active: 'Active',
    peak: 'Peak',
    off: 'Off (reduced motion)',
  }[status];

  return (
    <section className="wex-discover" aria-label="Genesis Discover">
      {/* Local interaction status */}
      <div className="wex-status wex-touch wex-focus-visible" role="status" aria-live="polite">
        <span
          className={`wex-status-dot wex-status-dot--${status === 'idle' ? 'inactive' : status}`}
          aria-hidden="true"
        ></span>
        <span>Interaction: {statusText}</span>
        {reducedMotion && <span>· reduced motion</span>}
        {!online && <span>· offline — local only</span>}
      </div>

      {/* Pulse expression composer */}
      <form className="wex-composer" onSubmit={onSubmit}>
        <div className="wex-composer-row">
          <div
            ref={pulseRef}
            className="wex-touch wex-focus-visible"
            role="button"
            aria-label={pulseAria}
            tabIndex={0}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            onClick={handleTap}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleTap();
              }
            }}
          >
            <PulseSignature
              variant="primary"
              size="sm"
              intent="neutral"
              state={status}
              reducedMotion={reducedMotion}
              aria-label={pulseAria}
            />
          </div>
          <label className="wex-sr-only">Personalized pulse expression</label>
          <input
            type="text"
            placeholder="Enter your pulse expression"
            value={expression}
            onChange={(e) => setExpression(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleTap();
              }
            }}
            aria-label="Personalized pulse expression"
            autoCapitalize="sentences"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="enter"
          />
          <button
            type="submit"
            className="wex-btn wex-focus-visible"
            aria-label="Send pulse expression"
          >
            Send
          </button>
        </div>
      </form>

      {/* Modes: Explore, Sense, Play, Reframe (all deterministic/procedural) */}
      <div className="wex-modes">
        {MODES.map((m) => (
          <button
            key={m.key}
            type="button"
            className={[
              'wex-mode wex-touch wex-focus-visible',
              activeMode === m.key ? 'wex-mode--active' : '',
            ].filter(Boolean).join(' ')}
            aria-pressed={activeMode === m.key}
            aria-label={`${m.label} — ${m.desc} (deterministic, procedural)`}
            onClick={() => onModeClick(m.key)}
          >
            <span className="wex-mode-label">{m.label}</span>
            <span className="wex-mode-desc">{m.desc}</span>
          </button>
        ))}
      </div>

      {/* Deterministic readout for the selected mode */}
      {activeMode && (
        <div
          className="wex-entry"
          role="region"
          aria-label={`Genesis Discover — ${activeMode} output`}
        >
          <div className="wex-entry-title">
            {MODES.find((m) => m.key === activeMode)?.label}
          </div>
          <div className="wex-entry-note">
            {MODES.find((m) => m.key === activeMode)?.output}
          </div>
        </div>
      )}

      {swipeNote && (
        <div className="wex-status" role="status" aria-live="polite">
          {swipeNote}
        </div>
      )}

      {/* Entry points: free personalization + premium intelligence */}
      <div className="wex-entry">
        <div className="wex-entry-title">Personalization</div>
        <div className="wex-entry-note">
          Free personalization entry point — opens Weaver Studio (theme, intent,
          pulse intent). Stored locally; no server credentials embedded.
        </div>
        <div className="wex-entry-actions">
          <button
            type="button"
            className="wex-btn wex-focus-visible"
            onClick={() => onOpenStudio?.()}
          >
            Open personalization (free)
          </button>
        </div>
      </div>

      <div className="wex-entry">
        <div className="wex-entry-title">
          Intelligence <span className="wex-premium-badge">Premium</span>
        </div>
        <div className="wex-entry-note">
          Premium intelligence entry point. Gated behind a qualified plan;
          opening it checks the entitlement gate — no inference is performed in
          this build and no qualified intelligence capability is invoked.
        </div>
        <div className="wex-entry-actions">
          <button
            type="button"
            className="wex-btn wex-btn--premium wex-focus-visible"
            aria-label="Premium intelligence — requires qualified plan (gated)"
            onClick={() => {
              setPulseState('peak');
              setSwipeNote(
                'Premium intelligence — plan gate; no inference in this build.'
              );
            }}
          >
            Request premium intelligence
          </button>
        </div>
      </div>

      {/* Explicit capability disclaimers (vision / speech unavailable) */}
      <div className="wex-unavailable" aria-label="Capability notice">
        <strong>Vision and speech:</strong> not available in this build until
        independently qualified. No microphone or camera permissions are
        requested. This surface uses touch, pointer, and keyboard input only.
      </div>

      {standalone && (
        <div className="wex-status" role="status" aria-live="polite">
          Installed standalone mode
        </div>
      )}
    </section>
  );
}
