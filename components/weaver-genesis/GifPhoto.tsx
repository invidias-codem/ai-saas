'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { GIF_IMAGE_BYTES } from '@/lib/ucol/routing/adaptiveGeneration';
import { getChatImageMimeType } from '@/lib/utils/chatImage';
import { scrubImageMetadata } from '@/lib/utils/imageScrubber';

const types = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];

async function prepare(file: File) {
  if (!types.includes(getChatImageMimeType(file) ?? '') || !file.size || file.size > 20 * 1024 * 1024) {
    throw new Error('Choose a photo up to 20 MB.');
  }
  let jpeg = await scrubImageMetadata(file, 1280);
  if (jpeg.size > GIF_IMAGE_BYTES) jpeg = await scrubImageMetadata(file, 896);
  if (jpeg.type !== 'image/jpeg' || !jpeg.size || jpeg.size > GIF_IMAGE_BYTES) throw new Error('Photo too large');
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject();
    reader.onerror = reader.onabort = () => reject();
    reader.readAsDataURL(jpeg);
  });
}

export function useGifPhoto(initial?: File) {
  const [file, select] = useState(initial);
  const [prepared, setPrepared] = useState<{ file: File; image?: string }>();
  useEffect(() => {
    let active = true;
    if (file) void prepare(file).then(
      image => { if (active) setPrepared({ file, image }); },
      () => { if (active) setPrepared({ file }); },
    );
    return () => { active = false; };
  }, [file]);
  const current = file && prepared?.file === file ? prepared : undefined;
  return {
    image: current?.image, pending: !!file && !current, failed: !!current && !current.image,
    choose: (next?: File) => { setPrepared(undefined); select(next); },
  };
}

export function GifPhoto({ image, choose, pending, failed }: ReturnType<typeof useGifPhoto>) {
  const input = useRef<HTMLInputElement>(null);
  return <div className="gif-photo">
    <input hidden type="file" accept={types.join(',')} ref={input} aria-label="GIF starting photo"
      onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) choose(file);
      }} />
    {image && <Image unoptimized src={image} alt="Starting frame for your GIF" width={76} height={76} />}
    <div>
      <button type="button" onClick={() => input.current?.click()}>{image ? 'Replace photo' : 'Add a starting photo'}</button>
      {(image || failed || pending) && <button type="button" onClick={() => choose()}>Remove</button>}
      {pending ? <p role="status">Preparing photo…</p> : failed ?
        <p role="alert">Couldn’t read this photo. Try a JPEG, PNG or WebP up to 20 MB, or remove it to use text only.</p> :
        <p>{image ? 'Replicate receives this photo when you generate the GIF.' : 'Optional · Choose one photo up to 20 MB.'}</p>}
    </div>
  </div>;
}
