/**
 * Centralized service-worker registration for Lattice OS.
 *
 * Registers the origin's service workers (public/sw-memory-center.js,
 * public/sw-telemetry.js) once per session, idempotently, with graceful
 * degradation when the browser lacks service-worker support. The SW
 * registration components import from here so there is a single registration
 * entry point and no duplicate or conflicting registrations.
 *
 * No credentials, tokens, or private data are handled here: registration only
 * touches the SW lifecycle. Both workers keep scope "/" and intercept only
 * their own narrow, documented fetch paths.
 */

const REGISTERED = new Map<string, ServiceWorkerRegistration>();
const IN_FLIGHT = new Map<
  string,
  Promise<{ registration: ServiceWorkerRegistration | null; error: Error | null }>
>();

export interface SWRegistrationResult {
  registration: ServiceWorkerRegistration | null;
  error: Error | null;
}

/**
 * Register a service worker script once per session. Repeated calls for the
 * same script URL return the existing registration without re-registering.
 * Returns { registration: null, error: null } when SWs are unsupported or
 * already registered — callers should treat that as success, not failure.
 */
export async function registerServiceWorker(
  scriptUrl: string,
  { scope = '/' }: { scope?: string } = {}
): Promise<SWRegistrationResult> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return { registration: null, error: null };
  }

  const existing = REGISTERED.get(scriptUrl);
  if (existing) return { registration: existing, error: null };

  const inFlight = IN_FLIGHT.get(scriptUrl);
  if (inFlight) return inFlight;

  const promise = (async () => {
    try {
      const registration = await navigator.serviceWorker.register(scriptUrl, { scope });
      REGISTERED.set(scriptUrl, registration);
      if (process.env.NODE_ENV === 'development') {
        console.debug(`[lattice] service worker registered: ${scriptUrl}`, registration);
      }
      return { registration, error: null };
    } catch (error) {
      return { registration: null, error: error as Error };
    }
  })();

  IN_FLIGHT.set(scriptUrl, promise);
  const result = await promise;
  IN_FLIGHT.delete(scriptUrl);
  return result;
}
