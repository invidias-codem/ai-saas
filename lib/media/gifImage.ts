import { GIF_IMAGE_BYTES, GIF_IMAGE_PREFIX } from '@/lib/ucol/routing/adaptiveGeneration';

export class InvalidGifImage extends Error {
  constructor() { super('Choose a readable photo and try again.'); }
}

/** Decode only bounded JPEGs and discard metadata and trailing bytes before inference. */
export async function cleanGifImage(uri: string): Promise<string> {
  const encoded = uri.slice(GIF_IMAGE_PREFIX.length);
  if (!uri.startsWith(GIF_IMAGE_PREFIX) || encoded.length > GIF_IMAGE_BYTES * 4 / 3) throw new InvalidGifImage();
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.toString('base64') !== encoded || !bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) {
    throw new InvalidGifImage();
  }
  const { default: sharp } = await import('sharp');
  try {
    const photo = sharp(bytes, { limitInputPixels: 1600 * 1600, failOn: 'warning' });
    const { width, height, format } = await photo.metadata();
    if (format !== 'jpeg' || width > 1600 || height > 1600) throw new InvalidGifImage();
    const output = await photo.rotate().resize(1280, 1280, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 85 }).toBuffer();
    if (output.length > GIF_IMAGE_BYTES) throw new InvalidGifImage();
    return GIF_IMAGE_PREFIX + output.toString('base64');
  } catch {
    throw new InvalidGifImage();
  }
}
