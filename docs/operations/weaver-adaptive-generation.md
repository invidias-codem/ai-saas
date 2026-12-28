# Weaver adaptive generation

Weaver uses the existing conversation endpoint with the generate operation. Review is local. The user can edit the prompt, include the last exchange, change the suggested format or return to chat. Only a confirmed request reaches paid execution. Routing uses deterministic rules and makes no additional model call to classify intent.

| User intent | Replicate model | Estimate used for review |
| --- | --- | --- |
| Everyday images | [FLUX Schnell](https://replicate.com/black-forest-labs/flux-schnell) | $0.003 per image |
| Posters, invitations or explicit typography | [Ideogram v3 Turbo](https://replicate.com/ideogram-ai/ideogram-v3-turbo) | $0.03 per image |
| GIF or video meme | [Wan 2.2 5B Fast](https://replicate.com/wan-video/wan-2.2-5b-fast) | $0.0125 at 480p or $0.025 at 720p per silent clip |
| Video | [Veo 3.1 Fast](https://replicate.com/google/veo-3.1-fast) | $0.10 per silent second or $0.15 with sound |
| Instrumental | [Lyria 2](https://replicate.com/google/lyria-2) | $0.06 for 30 seconds |

Review estimates are static. Check current provider pricing and accepted inputs before activation. Update the model table in `lib/ucol/routing/adaptiveGeneration.ts` and bump the quote version for incompatible changes. The server recalculates the route, estimated USD in millionths and credit total. It rounds up once per batch. Existing unlimited access shows as included. Check that the business can cover that usage before enabling.

## Staging setup

1. Keep `WEAVER_ADAPTIVE_GENERATION` unset while provisioning. This selects the legacy media review. Weaver full builds and scoped agent loops still need Trigger.dev.
2. Configure server secrets in the deployment environment. Images, Wan GIFs and memes use `REPLICATE_API_TOKEN`. Veo and music retain their optional overrides `REPLICATE_API_TOKEN_VIDEO` and `REPLICATE_API_TOKEN_MUSIC`. Set the same account for each relevant key on Vercel and Trigger.dev.
   - Apply `20261228130000_reaction_credential.sql` before deploying the updated video worker, then deploy the web app. With adaptive generation off, GIFs and memes still use Wan with the existing flat charge. Standard video keeps Veo 3 Fast.
   - New Wan jobs store `shared`. Previously submitted jobs marked `gif` still need the old worker credential. Jobs with no selector retain video lookup. Keep each account available until pending jobs finish, including during rollback. Roll back the web app first and let the updated worker drain the queue.
3. Verify `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, Supabase service credentials, the credit RPCs, `video_generation_jobs`, the private `video-artifacts` bucket, `TRIGGER_SECRET_KEY` and the deployed video completion and recovery tasks. A configured key alone cannot establish worker health.
4. Set `WEAVER_GENERATION_CREDITS_PER_USD` to the approved whole number of product credits per estimated provider dollar (1 through 999999). There is no default. Set `WEAVER_ADAPTIVE_GENERATION=true` and the same rate on the web app and image worker in staging and redeploy both. A missing or invalid rate blocks adaptive media.
5. Check poster and illustration overrides, GIF vs video, video length and sound, and the music duration without submitting. Test with mocked providers first. Only run paid smoke tests with an approved budget. Check the ledger, transcript, owner access, worker completion and export before production rollout.

## Photo to GIF

Select GIF and add a starting photo, or attach one photo in Weaver and ask to turn it into a GIF. Review the preview and motion prompt. The client prepares a JPEG up to 900,000 bytes. After confirmation, the server decodes and re-encodes it before credit authorization. Wan receives an inline image. The job stores a digest and the transcript contains the prompt and result reference. Text-only GIFs omit the image. Both use the same price and MP4-to-GIF export.

## Recovery

Set `WEAVER_ADAPTIVE_GENERATION=false` and redeploy to restore the legacy review. Reload open conversations. Keep workers and Redis available for existing jobs.

- The server checks premium access and thread ownership before dispatch. Changed quotes and repeated submissions return 409. Inspect history before starting a new request. The per-user Redis reservation lasts 24 hours. A new review may mint a new ID.
- There is no automatic fallback to a different model. Failed submissions and incomplete image batches attempt refunds for debited credits. Reconcile `WEAVER_REFUND_PENDING`, uncertain provider submissions, accepted jobs that later fail and interrupted requests against provider history and the credit ledger. Do not resubmit to reconcile.
- GIFs start as MP4 and use the existing GIF export. Images and music use temporary delivery links. The owner-scoped music handle expires after one hour. Save outputs promptly.
