"use client";

import { useEffect, useRef, useState } from "react";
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

  return <AsyncMedia allowGif={allowGif} envelope={envelope} />;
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
  const [pollCount, setPollCount] = useState(0);
  // Effect-local ref counter — updating it does NOT restart the effect,
  // so a pending fetch/response is never invalidated by a counter change.
  const pollCountRef = useRef(0);

  const MAX_POLL_ATTEMPTS = 80; // ~4 minutes at 3s intervals

  useEffect(() => {
    if (!envelope.pollUrl) return;
    pollCountRef.current = 0; // reset on new poll URL

    let cancelled = false;
    const interval = setInterval(async () => {
      if (cancelled) return;

      // Stop polling if we've exceeded the maximum attempts
      pollCountRef.current += 1;
      if (pollCountRef.current > MAX_POLL_ATTEMPTS) {
        if (cancelled) return;
        setStatus("delayed");
        setError("Generation is taking longer than expected. You can close this page and return later — your result will be ready when complete.");
        clearInterval(interval);
        return;
      }

      try {
        const res = await fetch(envelope.pollUrl!);
        if (!res.ok) throw new Error('Media status unavailable');
        const prediction: PolledPrediction = await res.json();

        switch (prediction.status) {
          case "succeeded":
            if (cancelled) return;
            setUrl(singleOutput(prediction));
            setDownloadUrl(prediction.downloadUrl ?? null);
            setStatus("succeeded");
            clearInterval(interval);
            break;
          case "failed":
          case "canceled":
            if (cancelled) return;
            setError(prediction.error?.detail || "Generation failed.");
            setStatus("failed");
            clearInterval(interval);
            break;
          case "starting":
          case "processing":
            break;
        }
      } catch (e: any) {
        if (cancelled) return;
        setError("Failed to check generation status.");
        setStatus("failed");
        clearInterval(interval);
      }
    }, 3000);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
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
