# LOICI-01 Phase D — Commercial Unit Economics

**Status:** Estimates only — research modeling, not verified against live usage or vendor quotes. All figures are assumptions to be validated before any commercial decision. Currency: USD/month unless noted. Research only — no paid provider commitments.

## Cost model structure

Per business customer per month, broken into:
- Infrastructure (self-hosted compute for isolated services)
- Inference (LLM/STT/TTS/image provider tokens)
- Licensing (Saas seats or self-hosted software; AGPL/GPL software has $0 license fee but infra/ops cost)
- Storage (documents, media, audit logs)
- Bandwidth (egress + document transfer)
- Email delivery (transactional: signing invites, notifications)
- Support (tiered)
- Payment processing (~2.9% + $0.30 per transaction)
- Expected usage (drives inference/storage/email volume)

Prioritization principle (LOICI-01): prioritize capabilities that replace measurable existing customer expenditure. E-signature (replaces per-envelope DocuSign/PandaDoc fees) and presentation/report generation (replaces designer time or paid deck tools) rank highest; BI and browser automation are secondary.

## Tier model: customers × seats × usage

Assumptions per tier (average business customer):

| Tier | Customers | Seats/customer | Docs signed/mo | Presentations/mo | Storage GB/customer | Support tier |
|------|-----------|----------------|----------------|------------------|---------------------|--------------|
| T1 | 10 | 5 | 50 | 5 | 20 | Community |
| T2 | 50 | 15 | 200 | 20 | 100 | Email |
| T3 | 100 | 30 | 500 | 50 | 250 | Email + SLA |
| T4 | 500 | 50 | 1,500 | 150 | 500 | Dedicated |
| T5 | 1,000 | 100 | 5,000 | 500 | 1,000 | Dedicated + CSM |

Unit cost assumptions (research estimates, validate before use):
- Self-hosted service node: $150/mo (2 vCPU/8GB) per capability service
- Inference: $0.0015 per 1K tokens (LLM), $0.04 per image, $0.015 per min audio
- Storage: $0.023/GB/mo
- Bandwidth: $0.09/GB egress
- Email: $0.001 per email
- Payment processing: 2.9% + $0.30 of revenue
- Support: Community $0, Email $50/customer/mo, SLA $150/customer/mo, Dedicated $500/customer/mo, Dedicated+CSM $1,500/customer/mo

## Aggregated monthly cost by tier (all capabilities, self-hosted)

| Cost component | T1 (10) | T2 (50) | T3 (100) | T4 (500) | T5 (1,000) |
|----------------|---------|---------|----------|----------|------------|
| Infrastructure (3 service nodes) | $450 | $450 | $900 | $2,250 | $4,500 |
| Inference (docs + presentations) | $60 | $300 | $750 | $2,250 | $7,500 |
| Licensing (AGPL self-hosted = $0) | $0 | $0 | $0 | $0 | $0 |
| Storage | $5 | $23 | $58 | $575 | $2,300 |
| Bandwidth | $18 | $90 | $225 | $1,125 | $4,500 |
| Email delivery | $15 | $75 | $188 | $1,875 | $7,500 |
| Support | $0 | $2,500 | $15,000 | $250,000 | $1,500,000 |
| **Subtotal (pre-payment, pre-revenue)** | **$548** | **$3,438** | **$17,121** | **$258,075** | **$1,526,300** |

## Revenue comparison: e-signature replacement (primary target)

DocuSign Business ~ $40–60/user/mo. LOICI replacement priced below to win displacement:

| Tier | Revenue/customer/mo (assumed $15/seat) | Total revenue | Payment processing (2.9%+$0.30) |
|------|----------------------------------------|---------------|---------------------------------|
| T1 | $75 | $750 | ~$40 |
| T2 | $225 | $11,250 | ~$345 |
| T3 | $450 | $45,000 | ~$1,320 |
| T4 | $750 | $375,000 | ~$10,950 |
| T5 | $1,500 | $1,500,000 | ~$43,530 |

**Contribution margin (revenue − subtotal − processing):**
- T1: ~$162 (positive, but support not staffed at this tier)
- T2: ~$7,467
- T3: ~$26,559
- T4: ~$105,975
- T5: ~$1,029,170

Support cost dominates T4/T5 in this model (dedicated/CSM staffing). At T5, support = $1.5M/mo vs revenue $1.5M — break-even before infra/inference. This indicates support staffing must scale sub-linearly (shared CSM pool, not 1:1000) or the CSM tier needs higher pricing.

## Capability-level unit economics (per customer/mo, T3 reference)

| Capability | Replaceable spend | LOICI cost/customer | Net | Disposition |
|------------|-------------------|---------------------|-----|-------------|
| E-signature | ~$60/seat × 30 = $1,800 (DocuSign) | ~$180 (infra+inference+email) | +$1,620 | Highest priority |
| Presentation gen | ~$25/seat × 30 = $750 (deck tool) | ~$60 | +$690 | High priority |
| BI/analytics | ~$25/seat × 30 = $750 | ~$90 (Metabase ext.) | +$660 | Medium (external provider) |
| Browser automation | ~$30/seat × 30 = $900 | ~$40 | +$860 | Medium |
| Media generation | covered by Replicate (existing) | $0 incremental | — | Existing |

## Key sensitivities

1. **Support staffing** is the largest cost at T4/T5 and must be modeled as a shared pool, not per-customer dedicated, or pricing must rise.
2. **AGPL licensing** carries no direct fee but adds ops/legal containment cost (isolated service boundary). Factor ~10–15% overhead for copyleft compliance and service isolation.
3. **Inference cost** scales with doc/presentation volume; at T5 it is $7.5k/mo — small relative to support but grows with usage.
4. **Payment processing** is ~2.9% of revenue — immaterial at these margins but include in pricing.

## Recommendation (Phase D output)

- Lead with e-signature (Documenso/DocuSeal as isolated services) — largest replaceable spend per customer, clearest displacement story.
- Add presentation generation (Presenton) second — moderate replaceable spend, permissive license.
- Treat BI (Metabase external) and browser automation (Browser Use isolated) as follow-ons; lower priority.
- Do not model ComfyUI or Formbricks for near-term commercialization (GPL/AGPL + no clear replaceable spend).
- Validate all unit costs with vendor quotes and a pilot before pricing; do not claim commercial readiness without supporting evidence (authorization boundary).
