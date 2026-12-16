'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { playSound } from './sound';
import {
  SAFE_DEFAULTS,
  PRESETS,
  applyPreset,
  newSeed,
  type StudioConfig,
  type StudioIntent,
  type StudioTheme,
} from './types';
import { personalizationStore, type StoredRecordV1 } from '@/lib/weaver-persistence';
import {
  signPersonalization as weaverSignPersonalization,
  type WeaverSignatureV1,
} from '@lattice-os/weaver-core';

const INTENT_LABELS: Record<StudioIntent, string> = {
  calm: 'Calm',
  focus: 'Focus',
  alert: 'Alert',
  playful: 'Playful',
  neutral: 'Neutral',
};

const EXPRESSION_COLOR_FIELDS: { key: keyof StudioTheme; label: string }[] = [
  { key: 'accent', label: 'Accent (pulse mark)' },
  { key: 'surface', label: 'Panel surface' },
  { key: 'text', label: 'Text' },
];

const PULSE_FIELDS: ('rate' | 'intensity')[] = ['rate', 'intensity'];

const OS_REDUCED_QUERY = '(prefers-reduced-motion: reduce)';

// Same convention as components/marketing/RosterGrid.tsx (useMediaQuery).
function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (callback) => {
      const media = window.matchMedia(query);
      media.addEventListener('change', callback);
      return () => media.removeEventListener('change', callback);
    },
    () => window.matchMedia(query).matches,
    () => false, // server snapshot
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function WeaverStudio() {
  const [seed, setSeed] = useState(newSeed);
  const [config, setConfig] = useState<StudioConfig>({ ...SAFE_DEFAULTS });
  const signature = useMemo<WeaverSignatureV1 | null>(() => weaverSignPersonalization({
    intent: config.intent,
    seed,
    companion_name: config.companionName,
    pulse: config.pulse,
    sound: config.sound,
    theme: config.theme,
  }), [config.intent, seed, config.companionName, config.pulse, config.sound, config.theme]);
  const [status, setStatus] = useState('');
  const [storedRecord, setStoredRecord] = useState<StoredRecordV1 | null>(null);
  const statusRef = useRef<HTMLDivElement | null>(null);

  const osReduced = useMediaQuery(OS_REDUCED_QUERY);
  const reducedMotion = config.reducedMotion || osReduced;

  // Load existing personalization from the shared store on mount.
  // Seed remains stable across reload: the stored seed is reused, so the
  // cosmetic signature and derived pulse/sound parameters are identical
  // after reload.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const existing = await personalizationStore.all();
      if (cancelled) return;
      if (existing.length > 0) {
        const record = existing[0];
        setStoredRecord(record);
        setSeed(record.personalization.seed ?? newSeed());
        setConfig({
          companionName: record.display_name,
          intent: record.personalization.intent,
          theme: record.personalization.theme,
          pulse: record.personalization.pulse,
          sound: record.personalization.sound,
          motionSpeed: 1,
          soundEnabled: record.feedback.modes.includes('sound'),
          vibrationEnabled: record.feedback.modes.includes('haptic'),
          reducedMotion: false,
        });
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Persist configuration changes to the shared store so the seed, pulse,
  // sound, theme and feedback preferences survive reload and are visible to
  // the homepage and mobile discovery surfaces that read from the same store.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const record: Parameters<typeof personalizationStore.put>[0] = {
        record_version: 1,
        personalization: {
          schema_version: 1,
          personalization_id: storedRecord?.personalization.personalization_id ?? crypto.randomUUID(),
          intent: config.intent,
          theme: config.theme,
          pulse: config.pulse,
          sound: config.sound,
          signature: (signature ?? {
            algorithm: 'weaver-sig/v1',
            params: { intent: config.intent, seed, personalization_version: 1 },
            digest: '',
            derived: {
              pulse: {
                rate: config.pulse.rate,
                intensity: config.pulse.intensity,
                color_hex: config.pulse.color,
              },
              sound: {
                oscillator: config.sound.oscillator,
                frequency_hz: config.sound.frequency_hz,
                duration_ms: config.sound.duration_ms,
                attack_ms: config.sound.attack_ms,
                decay_ms: config.sound.decay_ms,
                gain: config.sound.gain,
              },
              theme: {
                accent_hex: config.theme.accent,
                surface_hex: config.theme.surface,
              },
              motion: { rhythm: 0.5, easing: 'linear' as const, loop: true },
              feedback: {
                haptics: config.vibrationEnabled,
                auditory_character: 'neutral' as const,
              },
            },
            test_vector_version: 0,
          }) as unknown as StoredRecordV1['personalization']['signature'],
          created_at: storedRecord?.personalization.created_at ?? new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        display_name: config.companionName,
        feedback: {
          enabled: config.soundEnabled || config.vibrationEnabled,
          modes: [
            ...(config.soundEnabled ? ['sound'] : []),
            ...(config.vibrationEnabled ? ['vibration'] : []),
          ],
        },
        updated_at: new Date().toISOString(),
      };
      await personalizationStore.put(record);
    })();
    return () => { cancelled = true; };
  }, [config, seed, signature, storedRecord]);

  // Announce status changes to screen readers once the DOM has committed.
  useEffect(() => {
    if (!status || !statusRef.current) return;
    statusRef.current.textContent = status;
  }, [status]);

  const patch = useCallback((next: Partial<StudioConfig>) => {
    setConfig((prev) => ({ ...prev, ...next }));
  }, []);

  const handleName = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      patch({ companionName: event.target.value });
    },
    [patch],
  );

  const handleIntent = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const intent = event.target.value as StudioIntent;
      setConfig((prev) => applyPreset(prev, intent));
      setStatus(`Interaction style: ${INTENT_LABELS[intent]}`);
    },
    [],
  );

  const handlePreset = useCallback(
    (intent: StudioIntent) => {
      setConfig((prev) => applyPreset(prev, intent));
      setStatus(`Preset applied: ${INTENT_LABELS[intent]}`);
    },
    [],
  );

  const handleColor = useCallback(
    (key: 'accent' | 'surface' | 'text') =>
      (event: React.ChangeEvent<HTMLInputElement>) => {
        patch({ theme: { ...config.theme, [key]: event.target.value } });
      },
    [config.theme, patch],
  );

  const handlePulseColor = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      patch({ pulse: { ...config.pulse, color: event.target.value } });
    },
    [config.pulse, patch],
  );

  const handleRange = useCallback(
    (key: 'rate' | 'intensity') =>
      (event: React.ChangeEvent<HTMLInputElement>) => {
        patch({
          pulse: { ...config.pulse, [key]: clamp(Number(event.target.value), 0, 1) },
        });
      },
    [config.pulse, patch],
  );

  const handleMotionSpeed = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      patch({ motionSpeed: clamp(Number(event.target.value), 0.25, 2) });
    },
    [patch],
  );

  const handleOscillator = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      patch({ sound: { ...config.sound, oscillator: event.target.value as StudioConfig['sound']['oscillator'] } });
    },
    [config.sound, patch],
  );

  const handleSoundRange = useCallback(
    (key: 'frequency_hz' | 'duration_ms' | 'gain') =>
      (event: React.ChangeEvent<HTMLInputElement>) => {
        patch({ sound: { ...config.sound, [key]: Number(event.target.value) } });
      },
    [config.sound, patch],
  );

  const handlePlay = useCallback(() => {
    if (!config.soundEnabled) return;
    playSound(config.sound, true);
    if (
      config.vibrationEnabled &&
      typeof navigator !== 'undefined' &&
      'vibrate' in navigator
    ) {
      (navigator as Navigator).vibrate([Math.max(100, config.sound.duration_ms)]);
    }
    setStatus('Sound preview played');
  }, [config.sound, config.soundEnabled, config.vibrationEnabled]);

  const handleToggleSound = useCallback(() => {
    patch({ soundEnabled: !config.soundEnabled });
    setStatus(`Sound ${config.soundEnabled ? 'off' : 'on'}`);
  }, [config.soundEnabled, patch]);

  const handleToggleVibration = useCallback(() => {
    patch({ vibrationEnabled: !config.vibrationEnabled });
    setStatus(`Vibration ${config.vibrationEnabled ? 'off' : 'on'}`);
  }, [config.vibrationEnabled, patch]);

  const handleToggleReducedMotion = useCallback(() => {
    patch({ reducedMotion: !config.reducedMotion });
    setStatus(
      `Reduced motion ${!config.reducedMotion ? 'on' : 'off'}`,
    );
  }, [config.reducedMotion, patch]);

  const handleReset = useCallback(() => {
    setConfig({ ...SAFE_DEFAULTS });
    setSeed(newSeed());
    setStatus('Reset to safe defaults');
  }, []);

  const handleReseed = useCallback(() => {
    setSeed(newSeed());
    setStatus('Signature seed regenerated');
  }, []);

  // Idle loop: 2500–3500ms per SIGNATURE_ENGINE_SPEC §2, scaled by motion speed.
  const pulseDurationMs = useMemo(
    () => (3500 - config.pulse.rate * 1000) / config.motionSpeed,
    [config.pulse.rate, config.motionSpeed],
  );

  const ringOpacity = useMemo(
    () => clamp(0.4 + 0.6 * config.pulse.intensity, 0, 1),
    [config.pulse.intensity],
  );

  const surface = config.theme.surface;
  const text = config.theme.text;

  return (
    <div className="space-y-6 p-4 md:p-8 max-w-4xl mx-auto">
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Weaver Studio</h1>
          <p className="text-sm text-muted-foreground">
            Free companion personalization. Configure your companion’s name,
            expression, pulse, and sound. Preview updates immediately; nothing
            is sent to a server and no entitlement or authorization state is
            touched.
          </p>
        </div>
        <p className="text-xs text-muted-foreground">
          {reducedMotion ? 'Reduced motion: on' : 'Motion: allowed'}
        </p>
      </header>

      <div className="grid gap-5 md:grid-cols-12 lg:grid-cols-14">
        {/* ---------------- controls ---------------- */}
        <section
          className="md:col-span-6 lg:col-span-7 flex flex-col gap-5"
          aria-label="Personalization controls"
        >
          <fieldset className="rounded-lg border border-border p-4">
            <legend className="text-xs font-semibold text-muted-foreground">Companion</legend>
            <div className="mt-2 space-y-3">
              <label className="text-sm font-medium text-foreground block">
                Companion name
              </label>
              <input
                id="studio-companion-name"
                type="text"
                value={config.companionName}
                onChange={handleName}
                maxLength={40}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              />
            </div>
          </fieldset>

          <fieldset className="rounded-lg border border-border p-4">
            <legend className="text-xs font-semibold text-muted-foreground">Interaction style</legend>
            <div className="mt-2">
              <label className="text-sm font-medium text-foreground block mb-2">
                Style
              </label>
              <select
                id="studio-intent"
                value={config.intent}
                onChange={handleIntent}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                {Object.entries(PRESETS).map(([intent]) => (
                  <option key={intent} value={intent}>
                    {INTENT_LABELS[intent as StudioIntent]}
                  </option>
                ))}
              </select>
              <div className="mt-3 grid gap-2">
                {Object.entries(PRESETS).map(([intent]) => (
                  <button
                    key={intent}
                    type="button"
                    onClick={() => handlePreset(intent as StudioIntent)}
                    className={cn(
                      'flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm text-left text-foreground transition-colors',
                      config.intent === intent
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'hover:bg-accent hover:text-accent-foreground',
                    )}
                  >
                    <span className="font-medium">{INTENT_LABELS[intent as StudioIntent]}</span>
                    <span className="ml-auto text-xs text-muted-foreground">
                      {intent === 'alert' ? 'high rate · square tone'
                        : intent === 'calm' ? 'low rate · sine tone'
                        : intent === 'focus' ? 'mid rate · sine tone'
                        : intent === 'playful' ? 'variable · sawtooth tone'
                        : 'moderate pulse · sine tone'}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </fieldset>

          <fieldset className="rounded-lg border border-border p-4">
            <legend className="text-xs font-semibold text-muted-foreground">Expression colors</legend>
            <div className="mt-2 space-y-3">
              {EXPRESSION_COLOR_FIELDS.map(({ key, label }) => (
                  <div key={key} className="flex items-center gap-3">
                    <label className="text-sm text-foreground w-20">{label}</label>
                    <input
                      id={`studio-color-${key}`}
                      type="color"
                      value={config.theme[key]}
                      onChange={handleColor(key)}
                      className="h-9 w-9 rounded-md border-none bg-transparent cursor-pointer"
                      title={config.theme[key]}
                    />
                    <span className="text-xs text-muted-foreground ml-auto">
                      {config.theme[key]}
                    </span>
                  </div>
                ),
              )}
            </div>
          </fieldset>

          <fieldset className="rounded-lg border border-border p-4">
            <legend className="text-xs font-semibold text-muted-foreground">Pulse geometry</legend>
            <div className="mt-2 space-y-4">
              <div className="flex items-center gap-3">
                <label className="text-sm text-foreground w-20">Pulse color</label>
                <input
                  id="studio-pulse-color"
                  type="color"
                  value={config.pulse.color}
                  onChange={handlePulseColor}
                  className="h-9 w-9 rounded-md border-none bg-transparent cursor-pointer"
                  title={config.pulse.color}
                />
                <span className="text-xs text-muted-foreground ml-auto">{config.pulse.color}</span>
              </div>
              {PULSE_FIELDS.map((key) => (
                <div key={key} className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="text-sm text-foreground">
                      {key === 'rate' ? 'Pulse rate' : 'Visual intensity'}
                    </label>
                    <span className="text-xs text-muted-foreground">
                      {(config.pulse[key] * 100).toFixed(0)}%
                    </span>
                  </div>
                  <input
                    id={`studio-pulse-${key}`}
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={config.pulse[key]}
                    onChange={handleRange(key)}
                    className="w-full h-2 bg-secondary rounded-full accent-primary cursor-pointer"
                  />
                </div>
              ))}
            </div>
          </fieldset>

          <fieldset className="rounded-lg border border-border p-4">
            <legend className="text-xs font-semibold text-muted-foreground">Motion</legend>
            <div className="mt-2 space-y-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="text-sm text-foreground">Motion speed</label>
                  <span className="text-xs text-muted-foreground">
                    {config.motionSpeed.toFixed(2)}×
                  </span>
                </div>
                <input
                  id="studio-motion-speed"
                  type="range"
                  min="0.25"
                  max="2"
                  step="0.25"
                  value={config.motionSpeed}
                  onChange={handleMotionSpeed}
                  className="w-full h-2 bg-secondary rounded-full accent-primary cursor-pointer"
                />
              </div>
              <div className="flex items-center gap-3">
                <label className="text-sm text-foreground">Reduced motion</label>
                <Switch
                  id="studio-reduced-motion"
                  checked={config.reducedMotion}
                  onCheckedChange={handleToggleReducedMotion}
                  aria-label={
                    osReduced
                      ? 'Reduced motion (also requested by operating system)'
                      : 'Reduced motion'
                  }
                />
                <span className="text-xs text-muted-foreground ml-auto">
                  {osReduced ? 'OS override' : 'User setting'}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                When on, the pulse is a static mark and all transitions are
                instant. Honors your operating system’s
                “prefers-reduced-motion” setting automatically.
              </p>
            </div>
          </fieldset>

          <fieldset className="rounded-lg border border-border p-4">
            <legend className="text-xs font-semibold text-muted-foreground">Feedback preferences</legend>
            <div className="mt-2 space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-sm text-foreground">Sound</label>
                <Switch
                  id="studio-sound-enabled"
                  checked={config.soundEnabled}
                  onCheckedChange={handleToggleSound}
                />
              </div>
              <div className="flex items-center justify-between">
                <label className="text-sm text-foreground">Vibration</label>
                <Switch
                  id="studio-vibration-enabled"
                  checked={config.vibrationEnabled}
                  onCheckedChange={handleToggleVibration}
                  disabled={typeof navigator === 'undefined' || !('vibrate' in navigator)}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                Sound and vibration are independent: preview plays only when you
                press Play, never on its own.
              </p>
            </div>
          </fieldset>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleReset}
              className="flex-1 rounded-md border border-input bg-background px-4 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              Reset to safe defaults
            </button>
            <button
              type="button"
              onClick={handlePlay}
              disabled={!config.soundEnabled}
              className="rounded-md bg-primary px-5 py-2 text-sm font-semibold text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Play sound preview
            </button>
          </div>
        </section>

        {/* ---------------- preview ---------------- */}
        <section
          className="md:col-span-6 lg:col-span-7 flex flex-col items-center"
          aria-label="Companion preview"
        >
          <div
            className={cn(
              'relative flex h-72 w-full flex-col items-center justify-center rounded-xl border border-border p-6 transition-colors duration-200',
              reducedMotion ? 'duration-0' : 'duration-200',
            )}
            style={{
              backgroundColor: surface,
              color: text,
            }}
          >
            <div className="mb-2 text-base font-semibold">{config.companionName}</div>
            <div className="relative flex h-32 w-32 items-center justify-center">
              <div
                className={cn(
                  'absolute inset-0 flex items-center justify-center',
                  !reducedMotion ? 'wex-pulse--animate' : '',
                )}
                style={{
                  animationDuration: `${Math.round(pulseDurationMs)}ms`,
                }}
              >
                <svg
                  className="w-full h-full"
                  viewBox="0 0 32 32"
                  role="presentation"
                  aria-hidden="true"
                >
                  <circle
                    cx="16"
                    cy="16"
                    r="13"
                    fill="none"
                    stroke={config.pulse.color}
                    strokeWidth="2"
                    strokeOpacity={ringOpacity}
                    opacity={reducedMotion ? 0.7 : 1}
                  />
                </svg>
                <div
                  className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2"
                  style={{
                    width: 6 + 6 * config.pulse.intensity,
                    height: 6 + 6 * config.pulse.intensity,
                    backgroundColor: config.pulse.color,
                    borderRadius: '9999px',
                    opacity: clamp(0.5 + 0.5 * config.pulse.intensity, 0, 1),
                  }}
                />
              </div>
              <p className="absolute bottom-0 left-1/2 -translate-x-1/2 mt-2 text-xs text-muted-foreground">
                {reducedMotion ? 'Static mark (reduced motion)' : 'Idle pulse'}
              </p>
            </div>
            <p className="mt-4 text-sm text-muted-foreground text-center">
              Pulse color and ring mark the companion’s chosen accent; surface
              and text colors come from your expression colors. Motion speed
              scales the idle loop.
            </p>
          </div>

          <div className="mt-6 w-full">
            <h2 className="text-xs font-semibold text-muted-foreground mb-3">Procedural signature</h2>
            <div className="rounded-lg border border-border p-3 text-xs text-muted-foreground">
              <div className="mb-2">
                <span className="font-medium text-foreground">Algorithm</span>{' '}
                {signature?.algorithm ?? 'weaver-sig/v1'}
              </div>
              <div className="mb-2">
                <span className="font-medium text-foreground">Digest</span>
                <div className="mt-1 truncate" title={signature?.digest ?? ''}>
                  {signature?.digest ?? '…'}
                </div>
              </div>
              <div className="mb-2">
                <span className="font-medium text-foreground">Derived</span>
                <div className="mt-1">
                  pulse {signature?.derived.pulse.color_hex ?? '…'} ·
                  {signature?.derived.sound.oscillator ?? '…'} @{' '}
                  {signature?.derived.sound.frequency_hz ?? '…'}Hz ·
                  gain {(signature?.derived.sound.gain ?? 0).toFixed(2)}
                </div>
              </div>
              <div>
                <span className="font-medium text-foreground">Test vectors</span>{' '}
                v{signature?.test_vector_version ?? 0}
                <span className="text-[10px] text-muted-foreground ml-1">
                  (placeholder until Wave 2 vectors are ingested)
                </span>
              </div>
              <button
                type="button"
                onClick={handleReseed}
                className="mt-3 inline text-[10px] underline underline-offset-4"
              >
                Regenerate signature seed
              </button>
            </div>
          </div>
        </section>
      </div>

      <div ref={statusRef} role="status" aria-live="polite" className="sr-only">
        {status}
      </div>
    </div>
  );
}
