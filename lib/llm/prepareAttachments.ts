import { addAbortSignal } from 'node:stream';
import { getStorageClient, getStorageProjectId } from '@/lib/gcp/storage';
import { ValidationError } from '@/lib/security/inputValidation';
import { MAX_CHAT_IMAGE_BYTES, MAX_CHAT_IMAGES, MAX_CHAT_IMAGE_TOTAL_BYTES, MAX_CHAT_FILE_BYTES } from '@/lib/types/attachments';
import type { Attachment } from './types';
import { resolveConversationAttachment } from './conversationAttachment';
import { supportsNimImage } from './weaverModels';

export class AttachmentReadError extends Error {}

const MAX_TEXT = 120_000;
const UNSUPPORTED = 'Weaver can’t read this binary format. Export a copy as PDF, text, CSV or an image.';
const TOO_LARGE = 'This file is too large to analyze. Send a smaller file or split it into parts.';

async function readBytes(file: Attachment, userId: string, limit: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (file.base64Data && file.fileUri) throw new ValidationError('Choose a single upload source.');
  if (file.base64Data) {
    if (file.base64Data.length > Math.ceil(limit / 3) * 4) throw new ValidationError(TOO_LARGE);
    const bytes = Buffer.from(file.base64Data, 'base64');
    if (!bytes.length || bytes.length > limit || bytes.toString('base64') !== file.base64Data) {
      throw new ValidationError('Incomplete file. Reattach the original and try again.');
    }
    return bytes;
  }
  // Recheck even references loaded from the workspace document table.
  const owned = resolveConversationAttachment({ fileData: file }, userId);
  if (!owned?.fileUri) throw new ValidationError('Please reattach the file.');
  const bucket = 'genie-uploads-' + getStorageProjectId();
  const path = owned.fileUri.slice(('gs://' + bucket + '/').length);
  try {
    const source = getStorageClient().bucket(bucket).file(path)
      .createReadStream({ start: 0, end: limit, validation: false, decompress: false });
    if (signal) addAbortSignal(signal, source);
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of source) {
      size += chunk.length;
      if (size > limit) throw new ValidationError(TOO_LARGE);
      chunks.push(chunk);
    }
    if (!size) throw new AttachmentReadError();
    return Buffer.concat(chunks, size);
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof ValidationError) throw error;
    throw new AttachmentReadError();
  }
}

const mediaTypes = new Set([
  'image/heif', 'image/heic', 'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/aac',
  'audio/ogg', 'audio/flac', 'audio/mp4', 'video/mp4', 'video/webm', 'video/quicktime',
]);

// Read each object once before provider selection. Fall through to UTF-8 detection
// for unknown suffixes. Never interpret scripts or send arbitrary binaries.
export async function prepareAttachments(files: Attachment[], userId: string, signal?: AbortSignal) {
  if (files.length > MAX_CHAT_IMAGES) throw new ValidationError('Too many attachments.');
  const media: Attachment[] = [];
  let text = '';
  let bytesLeft = MAX_CHAT_IMAGE_TOTAL_BYTES;
  for (const file of files) {
    const type = file.mimeType.toLowerCase();
    const max = type.startsWith('image/') ? MAX_CHAT_IMAGE_BYTES : MAX_CHAT_FILE_BYTES;
    const bytes = await readBytes(file, userId, Math.min(bytesLeft, max), signal);
    bytesLeft -= bytes.length;
    const inline = (mimeType: string) => media.push({ name: file.name, mimeType, base64Data: bytes.toString('base64') });
    if (supportsNimImage(type) || mediaTypes.has(type)) {
      inline(type);
      continue;
    }
    if (type === 'application/pdf' || bytes.subarray(0, 5).toString() === '%PDF-') {
      if (!bytes.subarray(0, 5).equals(Buffer.from('%PDF-')) || !bytes.subarray(-1024).includes('%%EOF')) {
        throw new ValidationError('Invalid PDF structure');
      }
      const { extractPdfText } = await import('@/lib/fileProcessing/pdfExtractor');
      try {
        const extracted = await extractPdfText({ base64Data: bytes.toString('base64') });
        if (extracted.trim()) text += extracted;
        else inline('application/pdf');
      } catch {
        throw new ValidationError('This PDF could not be read. Check its password or export another copy.');
      }
    } else if (bytes.length >= 4 && bytes.readUInt32LE(0) === 0x04034b50) {
      const { extractOfficeText } = await import('./readOfficeText');
      text += await extractOfficeText(bytes);
    } else {
      let decoded: string;
      try { decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
      catch { throw new ValidationError(UNSUPPORTED); }
      if (!decoded.trim() || /[\u0000-\u0008\u000e-\u001f]/.test(decoded)) throw new ValidationError(UNSUPPORTED);
      text += decoded;
    }
    if (text.length > MAX_TEXT) throw new ValidationError(TOO_LARGE);
  }
  return { media, text, requiresGemini: media.some(file => !supportsNimImage(file.mimeType)) };
}
