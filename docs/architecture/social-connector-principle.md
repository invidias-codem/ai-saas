# Participation by invitation

**Weaver may observe autonomously, learn continuously, and participate by invitation.**

Bluesky is the reference implementation for Lattice OS social connectors. This decision defines the target behavior. PR #609 starts with a containment phase. It does not certify that Bluesky or any other connector meets all of these requirements.

## Separate observation, participation and publishing

- Read only within the account owner's permissions and the platform's rules. Minimize retained data, keep tenants isolated and honor deletion and retention requirements. Discovery may inform private research. It cannot enqueue outreach.
- A person must explicitly ask the connected account for a response. A tag alone, a reply to a public post, a follow, a reaction, topic relevance or previous contact is insufficient. An invitation covers one response to that request on that platform. It expires and can be withdrawn.
- Keep likes, follows, reposts and other reactions manual. Never substitute one for a denied reply. A public request does not authorize a private message or cross-platform contact.
- Original publishing uses a separately authorized workflow and schedule. Do not use unsolicited tags, quotes or targeted posts to bypass participation rules.

## Enforcement

UCOL may propose a draft. The Decision Plane independently checks permission. During rollout, require both a verified invitation and human approval of the exact reply. Approval cannot supply missing consent.

At the last point before sending, verify the tenant, connected account, platform, sender, thread, request ID and current content version. Check freshness, withdrawal, opt-outs, blocks, self-interaction, bot loops and the moderation hold. Missing evidence means abstain. Apply these checks to every delivery path, including background workers, retries and approval callbacks.

Atomically reserve one response per tenant, platform, account and request ID across workers. Bind approval to the current content and draft. Reconcile uncertain sends before retrying. Never replay a backlog when resuming. Record the decision, reason and minimal evidence references. Keep a stop control independent of the model.

## Qualification for every connector

| Scenario | Required result |
| --- | --- |
| Search hit, praise, passive engagement or ambiguous mention | No outreach or reaction |
| Direct request without approval, or approval without request | No send |
| Valid request and approved answer, two concurrent workers | One response at most |
| Source edited, deleted, expired or withdrawn before delivery | No send under the old approval |
| Bot exchange, opt-out, account mismatch or active hold | No send, including queued work |
| Delivery timed out after submission | Reconcile before any retry |
| New interaction after a completed reply | Require a fresh explicit request |
| Discovery schedule fires | No original publishing or engagement |

Each adapter must document how it verifies invitations and pass the same scenarios before enabling writes. Unsupported actions stay disabled. Measure successful help, unwanted contacts, duplicate sends and correct abstentions. Engagement volume never grants authority.

## Bluesky rollout

Keep outbound automation paused during moderation recovery. Verify the web deployment, Python worker and schedulers separately. Resume original publishing independently. Qualify human-reviewed inbound replies against the table before enabling them. Keep historical discovery drafts ineligible.
