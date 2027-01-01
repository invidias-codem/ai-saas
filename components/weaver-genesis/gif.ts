// Small, bounded GIF89a export for short reactions. Fixed RGB332 palette.
// Reset LZW before code 512 so each block uses 9-bit codes throughout.
export function gifWriter(width: number, height: number) {
  const bytes = [71, 73, 70, 56, 57, 97, width & 255, width >> 8, height & 255, height >> 8, 247, 0, 0];
  for (let i = 0; i < 256; i++) {
    bytes.push(Math.round((i >> 5) * 255 / 7), Math.round(((i >> 2) & 7) * 255 / 7), (i & 3) * 85);
  }
  bytes.push(33, 255, 11, ...new TextEncoder().encode('NETSCAPE2.0'), 3, 1, 0, 0, 0);
  const parts: BlobPart[] = [new Uint8Array(bytes)];
  return {
    add(rgba: Uint8ClampedArray) {
      const frame = [33, 249, 4, 4, 10, 0, 0, 0, 44, 0, 0, 0, 0, width & 255, width >> 8,
        height & 255, height >> 8, 0, 8];
      let buffer = 0, bits = 0;
      const block: number[] = [];
      const flush = () => {
        if (block.length) frame.push(block.length, ...block);
        block.length = 0;
      };
      function write(code: number) {
        buffer |= code << bits;
        bits += 9;
        while (bits >= 8) {
          block.push(buffer & 255);
          if (block.length === 255) flush();
          buffer >>= 8;
          bits -= 8;
        }
      }
      const dictionary = new Map<number, number>();
      let prefix = -1;
      write(256);
      for (let i = 0; i < rgba.length; i += 4) {
        const color = (rgba[i] & 224) | ((rgba[i + 1] >> 3) & 28) | (rgba[i + 2] >> 6);
        if (prefix < 0) { prefix = color; continue; }
        const key = (prefix << 8) | color;
        const known = dictionary.get(key);
        if (known !== undefined) { prefix = known; continue; }
        write(prefix);
        if (dictionary.size >= 252) { write(256); dictionary.clear(); }
        else dictionary.set(key, 258 + dictionary.size);
        prefix = color;
      }
      write(prefix);
      write(257);
      if (bits) block.push(buffer & 255);
      flush();
      frame.push(0);
      parts.push(new Uint8Array(frame));
    },
    finish: () => new Blob([...parts, new Uint8Array([59])], { type: 'image/gif' }),
  };
}

export async function exportGif(src: string, signal: AbortSignal) {
  // Fetch the private master once. Frame seeks then stay local, avoiding
  // repeated authenticated range requests and mobile rate-limit failures.
  if (!/^\/api\/video\/artifacts\/[0-9a-f-]{36}\/preview$/.test(src)) throw new Error('Invalid preview');
  const response = await fetch(src, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]),
    cache: 'no-store', redirect: 'error', mode: 'same-origin',
  });
  const maxBytes = 50 * 1024 * 1024;
  if (response.status !== 200 || response.headers.get('content-type')?.split(';')[0] !== 'video/mp4' ||
      Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    throw new Error('Video unavailable');
  }
  const master = await response.blob();
  if (!master.size || master.size > maxBytes) throw new Error('Invalid video size');
  signal.throwIfAborted();
  const video = document.createElement('video');
  const local = URL.createObjectURL(master);
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  function wait(event: string) {
    return new Promise<void>((resolve, reject) => {
      signal.throwIfAborted();
      const controller = new AbortController();
      const options = { signal: controller.signal };
      const timeout = setTimeout(fail, 10000);
      function cleanup() { controller.abort(); clearTimeout(timeout); }
      function fail() { cleanup(); reject(new Error('Video unavailable')); }
      signal.addEventListener('abort', fail, options);
      video.addEventListener('error', fail, options);
      video.addEventListener(event, () => { cleanup(); resolve(); }, options);
    });
  }
  try {
    const ready = wait('loadeddata');
    video.src = local;
    await ready;
    if (!Number.isFinite(video.duration) || video.duration <= 0 || !video.videoWidth) throw new Error('No frames');
    const scale = Math.min(1, 320 / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas unavailable');
    const writer = gifWriter(canvas.width, canvas.height);
    for (let i = 0; i < Math.min(80, Math.ceil(video.duration * 10)); i++) {
      if (i) {
        const sought = wait('seeked');
        video.currentTime = i / 10;
        await sought;
      }
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      writer.add(ctx.getImageData(0, 0, canvas.width, canvas.height).data);
    }
    return writer.finish();
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(local);
  }
}
