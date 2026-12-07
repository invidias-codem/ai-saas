# DESIGN_TRACEABILITY.md — Weaver PWA experience (WEX-PWA-01)

## 1. Header
- Repository: /Users/jjem/Projects/ai-saas
- Branch: wex-pwa-01-implementation (baseline f17d781b)
- Deliverables: DESIGN_TRACEABILITY.md + SIGNATURE_ENGINE_SPEC.md in docs/architecture/weaver-experience/pwa/
- File ownership: docs/architecture/weaver-experience/pwa/ design docs (this file owns the traceability; SIGNATURE_ENGINE_SPEC.md owns the pulse signature engine contract)
- Status: DESIGN ONLY — WEAVER_EXPERIENCE_IMPLEMENTATION=NOT_AUTHORIZED. Every endpoint, route, component behavior, and token below is a design proposal, not an implemented feature. No source writes, no runtime changes, no merge, no deploy.
- Exit condition (this file): refined, implementable design specifications + component inventory for the Weaver PWA experience, with Juice-1 determination and Weaver_Native_WEX01.zip blocker recorded.

## 2. Approved design inputs (pulse-first)

| Design | Scope | Implementation reference | MagicPath reference |
|---|---|---|---|
| Genesis Pulse | Free-tier mobile concept: pulse expression, discover, explore, sense, play, reframe, gestures, premium chat entry, development state, evolution state | GP-01…GP-10 (docs/architecture/weaver-experience/COMPONENT_BACKEND_MAP.md, work package B2) | Weaver Genesis Interactive Mobile 480399961155059712 / rev 480399961155059713 — opaque approved-design reference only; no implementation details inferred from it |
| Weaver Evolution | Personal Intelligence mobile concept: pulse-to-perception, signal status, sensors, journal, environmental pulse, nearby devices, personal memory, conversation, vision/voice milestones, verified capabilities | WE-01…WE-11 (COMPONENT_BACKEND_MAP.md B2) | None on record |
| Agent Pro | Advanced/Business mobile concept: tool catalog, code/data tools, web research, file access, artifacts, compute, runtime, workflows, tasks, memory, devices, actions, conversation Pro, plan/usage, teams, notifications, settings | AP-01…AP-18 (COMPONENT_BACKEND_MAP.md B2) | None on record |
| Weaver Studio | Personalization surface (theme/intent/controls) | WS-01…WS-03 (§6) | None on record |
| Lattice OS pulse-first homepage | Hero pulse identity, navigation, tier switch, cross-surface pulse entry points | LH-01…LH-03 (§6) | Lattice OS Pulse-first Homepage 480400706881335296 / rev 480400706881335297 — opaque approved-design reference only; no implementation details inferred from it |

Design priorities applied to every surface: premium industrial minimalism; tactile control surfaces (hairlines + subtle elevation over borders); distinctive pulse-based identity (single pulse mark, §3 of SIGNATURE_ENGINE_SPEC.md); mobile-first composition (375px width first, breakpoints §5); restrained animation (one looped pulse, ≤ 200ms transitions); strong typography (single face, tight display scale); responsive layouts; accessible contrast (§5); reduced-motion support (§5, SIGNATURE_ENGINE_SPEC §4); clear free vs premium distinctions (entitlement badges + plan gates, never palette splitting).

## 3. Juice-1 integration determination

Evidence retrieved (official docs, tryjuice.ai):
- https://tryjuice.ai/platform/docs/quick-start — Juice-1 model; POST https://api.tryjuice.ai/v1/generations with `Authorization: Bearer $JUICE_API_KEY`; key created in the Juice dashboard (API keys); generated design saved via GET /v1/generations/{id}/html.
- https://tryjuice.ai/platform/docs/agents — Streamable HTTP MCP server at https://api.tryjuice.ai/mcp with OAuth 2.1; `JUICE_API_KEY` as Bearer alternative for headless runs; tools create_generation / wait_for_generation / get_generation_html.

Runtime authorization check performed in this engineering runtime:
- `JUICE_API_KEY`: not set in environment; no Juice entry in /Users/jjem/Projects/ai-saas/.env, .env.local, or .env.local.example (none of those files contain a Juice key).
- MCP/OAuth: no Juice MCP client credentials or OAuth grant on record in this runtime.
- No browser-based sign-in available in this headless subagent session; credentials were not requested, and no secrets were accepted or disclosed.

Determination: No authorized Juice-1 integration is available within this engineering runtime.

Consequence (binding): Juice-1 was NOT invoked, NOT used to refine any design, and NO Juice-1 output is incorporated into these specifications. Approved pulse-first designs are preserved unchanged from their approved state. No credits purchased; no paid service activated; no secrets disclosed. If an authorized JUICE_API_KEY is provisioned later, re-open §3, generate via Juice-1 with the approved designs as the brief, and re-run this traceability before claiming any Juice-1 influence.

## 4. Reference package blocker — Weaver_Native_WEX01.zip

Search performed: /Users/jjem/Projects, /Users/jjem/Downloads, /Users/jjem/Documents, /Users/jjem/Desktop, and /Users/jjem (maxdepth 3) — no match for Weaver_Native_WEX01.zip (case-insensitive). No download source URL or locator was provided with this task, and none exists in the repo (git grep found no reference to it).

Precise blocker: the Weaver_Native_WEX01.zip reference package is absent from the local workspace and cannot be located or fetched from any known location. Design proceeds from the approved pulse-first designs in §2 and the MagicPath component IDs as opaque references only; no implementation details are inferred from screenshots (none available in this runtime).

## 5. Refined design system (implementable)

### 5.1 Tokens (CSS custom properties)
| Token | Value | Use |
|---|---|---|
| --wex-surface | #0b0c0e | Page base (industrial dark) |
| --wex-panel | #131519 | Cards, sheets, control surfaces |
| --wex-hairline | #2a2e34 | Dividers, input borders |
| --wex-text | #eaecf0 | Primary text (≥ 7:1 vs surface) |
| --wex-text-weak | #8b909a | Secondary text (≥ 4.5:1 vs surface) |
| --wex-pulse | #7c6ef6 | Pulse signature accent only — identity + active states |
| --wex-premium-badge | #7c6ef6 | Premium entitlement badge (gate-marked, same hue as pulse) |
| --wex-radius-panel | 12px | Panels |
| --wex-radius-sheet | 16px | Sheets/modals |
| --wex-radius-pill | 50% | Chips, badges, tier switches |
| --wex-space-unit | 4px | All spacing multiples of 4 |
| --wex-duration-fast | 150ms | Max transition duration |
| --wex-focus-ring | 2px solid --wex-pulse, offset 2px | Focus-visible |

Typography: single typeface (Inter, system-ui fallback); display letter-spacing -0.02em, line-height 1.25; body line-height 1.5; strong hierarchy via size/weight only, never color.

### 5.2 Layout & motion
- Mobile-first breakpoints: sm 640px / md 768px / lg 1024px / xl 1280px; design at 375px width first, scale up.
- Restrained animation: transitions ≤ 150–200ms; list stagger ≤ 50ms per item; the only looping motion is the pulse signature (SIGNATURE_ENGINE_SPEC.md §4).
- Reduced motion: `prefers-reduced-motion` disables all keyframes and parallax; pulse becomes a static solid mark; transitions set to 0ms; honored via media query + JS matchMedia re-render.
- Tactile controls: hairline borders + subtle panel elevation, touch targets ≥ 44px, active states via opacity (no layout shift).

### 5.3 Accessibility
- Contrast: body text ≥ 4.5:1 (AA), large text ≥ 3:1, UI components ≥ 3:1 against adjacent surface.
- Focus-visible ring per --wex-focus-ring; visible focus on every interactive control.
- Free vs premium: premium surfaces carry an explicit entitlement badge + plan gate check (R15 /app/api/weaver/v1/plan/check, R16 /api/weaver/v1/plan/usage — design proposals only); free surfaces never imply premium features through styling alone.

## 6. Component inventory (design-only)

| CID | Component | Source design | Surface / mobile composition | Entitlement | Implementation reference | Status |
|---|---|---|---|---|---|---|
| GP-01 | Pulse expression (composer input) | Genesis Pulse | Mobile-first, bottom-anchored composer | Free | COMPONENT_BACKEND_MAP GP-01; MagicPath Weaver Genesis Interactive Mobile 480399961155059712 / rev 480399961155059713 | Design proposal |
| GP-02 | Discover mode feed | Genesis Pulse | Vertical feed, mobile | Free | COMPONENT_BACKEND_MAP GP-02 (UNMAPPED) | Design proposal |
| GP-03 | Explore feature gallery | Genesis Pulse | Grid, mobile-first | Free | COMPONENT_BACKEND_MAP GP-03 | Design proposal |
| GP-04 | Sense ambient signals | Genesis Pulse | Signal row, mobile | Free | COMPONENT_BACKEND_MAP GP-04 | Design proposal |
| GP-05 | Play sandbox | Genesis Pulse | Full-screen sheet, mobile | Free | COMPONENT_BACKEND_MAP GP-05 (UNMAPPED) | Design proposal |
| GP-06 | Reframe insight | Genesis Pulse | Composer overlay, mobile | Free | COMPONENT_BACKEND_MAP GP-06 | Design proposal |
| GP-07 | Gesture interactions | Genesis Pulse | Gesture-driven nav, mobile | Free | COMPONENT_BACKEND_MAP GP-07 (client-only) | Design proposal |
| GP-08 | Premium chat entry | Genesis Pulse | Paywall-gated entry point | Premium | COMPONENT_BACKEND_MAP GP-08; PaywallPage pattern | Design proposal |
| GP-09 | Development state | Genesis Pulse | Milestone list, mobile | Free | COMPONENT_BACKEND_MAP GP-09 (UNMAPPED) | Design proposal |
| GP-10 | Evolution state | Genesis Pulse | Timeline, mobile | Free | COMPONENT_BACKEND_MAP GP-10 (UNMAPPED) | Design proposal |
| WE-01 | Pulse-to-perception transition | Weaver Evolution | Transition sheet, mobile | Personal Intelligence | COMPONENT_BACKEND_MAP WE-01 (UNMAPPED) | Design proposal |
| WE-02 | Signal status | Weaver Evolution | Status strip | Personal Intelligence | COMPONENT_BACKEND_MAP WE-02 | Design proposal |
| WE-03 | Sensor capability status | Weaver Evolution | Capability grid | Personal Intelligence | COMPONENT_BACKEND_MAP WE-03 | Design proposal |
| WE-04 | Journal | Weaver Evolution | List + editor, mobile | Personal Intelligence | COMPONENT_BACKEND_MAP WE-04 | Design proposal |
| WE-05 | Environmental pulse | Weaver Evolution | Ambient pulse readout | Personal Intelligence | COMPONENT_BACKEND_MAP WE-05 | Design proposal |
| WE-06 | Nearby devices | Weaver Evolution | Device list | Personal Intelligence | COMPONENT_BACKEND_MAP WE-06 (deviceSync non-authoritative, G2) | Design proposal |
| WE-07 | Personal memory | Weaver Evolution | Memory graph view | Personal Intelligence | COMPONENT_BACKEND_MAP WE-07 | Design proposal |
| WE-08 | Conversation | Weaver Evolution | Chat with Composer | Personal Intelligence | COMPONENT_BACKEND_MAP WE-08 | Design proposal |
| WE-09/WE-10 | Vision/Voice development milestones | Weaver Evolution | Milestone cards | Personal Intelligence | COMPONENT_BACKEND_MAP WE-09/WE-10 (UNMAPPED) | Design proposal |
| WE-11 | Verified capability milestones | Weaver Evolution | Milestone list | Personal Intelligence | COMPONENT_BACKEND_MAP WE-11 | Design proposal |
| AP-01…AP-18 | Agent Pro surfaces (tools, compute, runtime, workflows, tasks, plan, teams, settings, …) | Agent Pro | Desktop-capable, responsive from mobile up | Agent Pro | COMPONENT_BACKEND_MAP AP-01…AP-18 | Design proposal |
| LO-01…LO-08 | Lattice OS surfaces (world model, delta, decision plane, memory inspection, devices, R&D, runtime, governance) | Lattice OS | Web/desktop | Lattice OS | COMPONENT_BACKEND_MAP LO-01…LO-08 | Design proposal |
| WS-01 | Personalization controls (theme, intent, pulse intent) | Weaver Studio | Studio panel, responsive | Free + Premium tiered controls | None on record (new) | Design proposal |
| WS-02 | Weaver Studio preview canvas | Weaver Studio | Preview surface | Free | None on record (new) | Design proposal |
| WS-03 | Personalization entitlement gate | Weaver Studio | Badge + plan check | Premium | R15/R16 gate pattern | Design proposal |
| LH-01 | Homepage pulse hero | Lattice OS pulse-first homepage | Above-fold, mobile-first stack, xl pulse signature | Free | MagicPath Lattice OS Pulse-first Homepage 480400706881335296 / rev 480400706881335297 | Design proposal |
| LH-02 | Homepage navigation + tier switch | Lattice OS pulse-first homepage | Sticky nav, mobile-down | Free/Premium | MagicPath Lattice OS Pulse-first Homepage 480400706881335296 / rev 480400706881335297 | Design proposal |
| LH-03 | Homepage pulse entry points | Lattice OS pulse-first homepage | Cross-surface links to GP/WE surfaces | Per target | MagicPath Lattice OS Pulse-first Homepage 480400706881335296 / rev 480400706881335297 | Design proposal |
| PulseSignature | Shared pulse signature mark | All pulse-first designs | sm (composer) → xl (hero) | Free | SIGNATURE_ENGINE_SPEC.md §5 | Design proposal |

All rows: WEAVER_EXPERIENCE_IMPLEMENTATION=NOT_AUTHORIZED — design proposals only, no implemented source.

## 7. Traceability matrix (approved design → refined spec)

| Approved design | Refined spec section | Component CIDs | MagicPath reference | Disposition |
|---|---|---|---|---|
| Genesis Pulse | §5 design system; §6 GP rows; SIGNATURE_ENGINE_SPEC §7 (composer) | GP-01…GP-10 | 480399961155059712 / rev 480399961155059713 | Preserved unchanged; Juice-1 not applied |
| Weaver Evolution | §6 WE rows | WE-01…WE-11 | None on record | Preserved unchanged |
| Agent Pro | §6 AP rows | AP-01…AP-18 | None on record | Preserved unchanged |
| Weaver Studio | §6 WS rows | WS-01…WS-03 | None on record | Preserved unchanged |
| Lattice OS pulse-first homepage | §5 layout; §6 LH rows; SIGNATURE_ENGINE_SPEC §7 (hero) | LH-01…LH-03 | 480400706881335296 / rev 480400706881335297 | Preserved unchanged |

## 8. Exit condition
- DESIGN_TRACEABILITY.md and SIGNATURE_ENGINE_SPEC.md written to docs/architecture/weaver-experience/pwa/.
- Component inventory complete (GP/WE/AP/LO/WS/LH + PulseSignature primitive), all design-only.
- Juice-1 determination recorded (§3): not authorized in this runtime; not used; no claim of use.
- Weaver_Native_WEX01.zip blocker recorded (§4): absent from workspace, no locator provided.
- No source modified, nothing merged, nothing deployed.

End of traceability.