/**
 * Legacy gateway tokens do not attest a registered device or an approval.
 * Keep the desktop lifecycle API, but never poll, run or acknowledge commands
 * until the gateway supplies independently verified, revocable command leases.
 */
export class RelayPoller {
  constructor(_gatewayUrl: string, _userId: string, _deviceId: string) {}

  start(_intervalMs = 5000): void {
    console.warn('[RelayPoller] Remote commands unavailable pending device authorization.');
  }

  stop(): void {
    // No timers, leases or commands exist while delivery is suspended.
  }
}
