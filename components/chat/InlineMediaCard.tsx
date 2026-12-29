"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { MediaEnvelope } from "@/lib/media/envelope";
import { GenerationLoading, GenerationError, GenerationEmpty } from "@/components/media/GenerationStates";
import { GifExport } from "@/components/weaver-genesis/GifExport";
import { VideoResult } from '@/components/media/VideoResult';

interface PolledPrediction {
  status: "starting" | "processing" | "succeeded" | "failed" | "canceled";
  output?: string | string[];
  downloadUrl?: string;
  error?: { detail?: string };
}

function singleOutput(p: PolledPrediction): string | null {
  return typeof p.output === "string" ? p.output : null;
}

/**
 * Renders a media tool result inline in the chat bubble.
 *  - image: synchronous — renders the URL grid directly.
 *  - music/video: asynchronous — polls `envelope.pollUrl` (prediction already
 *    created by the tool) and swaps to an <audio>/<video> player on completion.
 *
 * Reuses `useMediaGeneration`'s status lifecycle implicitly via the same
 * Replicate status contract, and `GenerationStates` for loading/error/empty UI.
 */
export function InlineMediaCard({ envelope, allowGif }: { envelope: MediaEnvelope; allowGif?: boolean }) {
  if (envelope.type === "image") {
    return <ImageGrid urls={envelope.urls ?? []} />;
  }

  return <AsyncMedia key={envelope.pollUrl} allowGif={allowGif} envelope={envelope} />;
}

function ImageGrid({ urls }: { urls: string[] }) {
  if (urls.length === 0) {
    return <GenerationEmpty accent="violet" label="No images were generated." />;
  }
  return (
    <div className="grid grid-cols-2 gap-2 mt-2">
      {urls.map((url) => (
        <div key={url} className="relative aspect-square rounded-xl overflow-hidden border border-border/50">
          <Image alt="Generated" fill unoptimized src={url} className="object-contain" />
        </div>
      ))}
    </div>
  );
}

function AsyncMedia({ envelope, allowGif }: { envelope: MediaEnvelope; allowGif?: boolean }) {
  const [status, setStatus] = useState<"processing" | "succeeded" | "failed" | "delayed">(
    envelope.pollUrl ? "processing" : "failed"
  );
  const [url, setUrl] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [error, setError] = useState<string | null>(
    envelope.pollUrl ? null : "Missing poll URL for media generation."
  );

  useEffect(() => {
    const urlToCheck = envelope.pollUrl;
    if (!urlToCheck) return;

    // Keep the original four-minute UI budget even when a request hangs.
    const controller = new AbortController();
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    let attempts = 0;
    let transientFailures = 0;
    const deadline = setTimeout(delay, 240_000);

    function stop() {
      closed = true;
      clearTimeout(timer);
      clearTimeout(deadline);
      controller.abort();
    }

    function delay() {
      if (closed) return;
      stop();
      setError("This is taking longer than expected. Reopen this note to check the same request.");
      setStatus("delayed");
    }

    async function poll() {
      if (closed || !urlToCheck) return;
      attempts += 1;
      let retryable = true;
      try {
        const res = await fetch(urlToCheck, { signal: controller.signal });
        retryable = res.status === 429 || res.status >= 500;
        if (!res.ok) throw new Error("Media status unavailable");
        const prediction: PolledPrediction = await res.json();

        if (closed) return;
        transientFailures = 0;
        switch (prediction.status) {
          case "succeeded": {
            const output = singleOutput(prediction);
            if (!output) throw new Error("Missing media output");
            stop();
            setUrl(output);
            setDownloadUrl(prediction.downloadUrl ?? null);
            setStatus("succeeded");
            return;
          }
          case "failed":
          case "canceled":
            stop();
            setError(prediction.error?.detail || "Generation failed.");
            setStatus("failed");
            return;
          case "starting":
          case "processing":
            if (attempts >= 80) return delay();
            timer = setTimeout(poll, Math.min(12_000, 3_000 * (1 + Math.floor(attempts / 5))));
            return;
          default:
            throw new Error("Unknown media status");
        }
      } catch {
        if (closed) return;
        if (retryable && attempts < 80 && transientFailures < 2) {
          transientFailures += 1;
          timer = setTimeout(poll, 3_000 * 2 ** transientFailures);
          return;
        }
        stop();
        setError("Failed to check generation status. Reopen this note to check again.");
        setStatus("failed");
      }
    }

    timer = setTimeout(poll, 3_000);
    return stop;
  }, [envelope.pollUrl]);

  if (status === "failed") {
    return <GenerationError message={error ?? "Generation failed."} />;
  }

  if (status === "delayed") {
    return <GenerationLoading accent={envelope.type === "video" ? "pink" : "emerald"} title={envelope.type === "video" ? "Creating your video..." : "Composing your track..."} subtitle={error ?? "Generation is delayed. You can close this page and return later."} />;
  }

  if (status === "succeeded" && url) {
    return envelope.type === "video" ? (
      <>
      <VideoResult
        previewUrl={url}
        downloadUrl={downloadUrl}
        playbackError={playbackError}
        previewAttempt={previewAttempt}
        onPlaybackError={() => setPlaybackError('Video preview unavailable. Try downloading the MP4 or retry the preview.')}
        onPlaybackReady={() => setPlaybackError(null)}
        onRetry={() => { setPlaybackError(null); setPreviewAttempt(attempt => attempt + 1); }}
      />
      {allowGif && <GifExport src={url} />}
      </>
    ) : (
      <audio controls className="w-full rounded-xl mt-2" src={url} />
    );
  }

  return (
    <GenerationLoading
      accent={envelope.type === "video" ? "pink" : "emerald"}
      title={envelope.type === "video" ? "Creating your video..." : "Composing your track..."}
      subtitle="This may take a moment."
    />
  );
}
