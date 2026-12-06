"use client";

import { useEffect } from "react";
import { registerServiceWorker } from "@/lib/install/sw-registration";

/**
 * Registers the Sovereign AI Telemetry Service Worker (public/sw-telemetry.js).
 * Guarded for the browser; if registration or SW is unavailable, telemetry
 * simply doesn't capture at the edge (graceful degradation — never blocks UI).
 */
export function TelemetryServiceWorker() {
  useEffect(() => {
    void registerServiceWorker("/sw-telemetry.js", { scope: "/" });
  }, []);

  return null;
}
