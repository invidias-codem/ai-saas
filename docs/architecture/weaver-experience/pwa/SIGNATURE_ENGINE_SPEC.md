# SIGNATURE_ENGINE_SPEC.md — Weaver pulse signature engine (PWA)

## 1. Purpose
Single controllable source for the Weaver distinctive pulse-based identity: one pulse mark, one accent color, rendered identically across free and premium surfaces. This spec is the implementable contract for the PulseSignature primitive used by Genesis Pulse (composer), Lattice OS pulse-first homepage (hero), and Weaver Studio (preview).

Status: design proposal — WEAVER_EXPERIENCE_IMPLEMENTATION=NOT_AUTHORIZED. No implementation source written here; no source modified by this spec.

## 2. Identity principles
- One mark: a single rounded pulse ring (the "signature pulse"), reused everywhere; never redrawn per surface.
- One accent color: --wex-pulse (#7c6ef6), reserved exclusively for the pulse identity and active states. Free and premium variants are geometrically identical; premium distinction is an entitlement badge + plan gate (R15/R16), never a separate palette.
- Restrained animation: one loop, 2500–3500ms, ease-in-out, opacity + transform only (compositor-driven; no layout-property animation).
- Mobile-first: sizes from 28px (composer) to 140px (homepage hero), scaling in 4px grid steps.
- Honor reduced motion unconditionally: `prefers-reduced-motion` renders a static solid mark with zero keyframes.

## 3. Token contract (CSS custom properties)

| Token | Value | Meaning |
|---|---|---|
| --wex-pulse-color | #7c6ef6 | Pulse accent |
| --wex-pulse-color-premium | #7c6ef6 | Same hue; premium distinction via badge/gate only |
| --wex-pulse-duration | 3000ms | One idle loop (2500–3500ms range) |
| --wex-pulse-easing | ease-in-out | Idle loop easing |
| --wex-pulse-scale | 0.92 → 1 → 0.92 | Idle scale range |
| --wex-pulse-opacity | 0.55 → 0.9 → 0.55 | Idle opacity range |
| --wex-pulse-glow | 0 0 24px rgba(124,110,246,0.35) | Optional idle glow (premium-equivalent restraint: identical in free) |
| --wex-pulse-size-sm | 28px | Composer mark |
| --wex-pulse-size-md | 64px | Studio preview mark |
| --wex-pulse-size-lg | 100px | Section mark |
| --wex-pulse-size-xl | 140px | Homepage hero mark |
| --wex-pulse-border-width | 2px | Ring stroke |

## 4. States and behaviors

| State | Trigger | Rendering | Motion |
|---|---|---|---|
| Idle | Default resting state | Solid ring, --wex-pulse-color | One ease-in-out loop per --wex-pulse-duration |
| Active | User interaction (expression sent, tap) | Brighter opacity peak (0.9) | Single non-looping ease-in-out, ≤ 300ms, then return to idle |
| Peak | Temporary emphasis | Full opacity ring | ≤ 200ms, then idle |
| Off | `prefers-reduced-motion` = reduce | Static solid ring, mid-opacity 0.7 | None — all keyframes disabled, transitions 0ms |

Active/peak states are interaction-triggered only; no autoplay loops beyond the idle pulse when motion is allowed.

## 5. Component contract (implementable)

PulseSignature({ variant: "primary" | "premium", size: "sm" | "md" | "lg" | "xl", intent: string, reducedMotion?: boolean })

- Renders an SVG ring (role="presentation", aria-hidden) plus a visually-hidden `aria-label` built from `intent` (e.g. "Weaver pulse — active"), so the mark is identifiable without exposing decorative markup.
- `variant` changes nothing visually (geometrically identical); it exists to make the free/premium boundary explicit at the call site and to carry the entitlement gate check upstream (plan check R15/R16).
- `size` maps to --wex-pulse-size-*; fallback to md.
- `reducedMotion` prop overrides the OS media query when passed; otherwise the engine reads `matchMedia('(prefers-reduced-motion: reduce)')` and re-renders on change.
- CSS-only animation via @keyframes bound to a `.wex-pulse--animate` class removed under reduced motion. No animation library; no JS-driven motion loop.

## 6. Accessibility
- Contrast: pulse ring ≥ 3:1 against --wex-surface (UI component minimum); adjacent intent labels ≥ 4.5:1 against surface.
- Focus: any control wrapping PulseSignature shows --wex-focus-ring on focus-visible.
- Motion: idle loop stops under reduced motion; no parallax; no autoplay audio; transitions ≤ 200ms everywhere else.
- Touch: pulse surfaces that are interactive meet ≥ 44px touch targets.

## 7. Integration points
- Genesis Pulse composer input (GP-01): PulseSignature size=sm, variant=primary, state active on expression sent.
- Lattice OS pulse-first homepage hero (LH-01): PulseSignature size=xl, variant=primary, state idle loop; opacity fades with hero scroll (opacity only, ≤ 200ms).
- Weaver Studio personalization preview (WS-01/WS-02): PulseSignature size=md, state controlled by selected intent.

## 8. Verification checklist (design gate, no source)
- [ ] Idle, active, peak, and off states render at 375px and 1440px widths.
- [ ] prefers-reduced-motion → static mark, no @keyframes, transitions 0ms.
- [ ] Contrast: ring ≥ 3:1 on --wex-surface; labels ≥ 4.5:1.
- [ ] Free (primary) and premium variants geometrically identical; premium distinction present only as entitlement badge/gate.
- [ ] matchMedia change re-renders without layout shift.

End of signature engine spec.