import { MAX_INLINE_DOCUMENT_BYTES, readInlineChatFile } from '@/lib/utils/readChatFile';

const original = Object.getOwnPropertyDescriptor(globalThis, 'FileReader');
const read = jest.fn();
class Reader {
  result: string | null = null;
  error: DOMException | null = null;
  onload!: () => void;
  onerror!: () => void;
  onabort!: () => void;
  readAsDataURL() { read(this); }
  abort() { this.onabort(); }
}

beforeEach(() => {
  Object.defineProperty(globalThis, 'FileReader', { configurable: true, value: Reader });
  read.mockReset().mockImplementation((reader: Reader) => {
    reader.error = new DOMException('Unavailable data URL', 'NotReadableError');
    reader.onerror();
  });
});
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'FileReader', original);
  else Reflect.deleteProperty(globalThis, 'FileReader');
  jest.restoreAllMocks();
});

function documentFile(size = 4) {
  const bytes = Uint8Array.from({ length: size }, (_, i) => i % 251);
  return new File([bytes], 'fixture.pdf', { type: 'application/pdf' });
}

it('retains a complete data URL without a second read on older WebKit', async () => {
  const file = documentFile();
  const retry = jest.spyOn(file, 'arrayBuffer');
  read.mockImplementation((reader: Reader) => {
    reader.result = 'data:application/pdf;base64,AAECAw==';
    reader.onload();
  });
  const signal = new AbortController().signal;
  Object.defineProperty(signal, 'throwIfAborted', { value: undefined });
  await expect(readInlineChatFile(file, signal)).resolves.toBe('AAECAw==');
  expect(retry).not.toHaveBeenCalled();
});

it.each([1, 12288, 12289, 12290, 1024 * 1024 + 1, MAX_INLINE_DOCUMENT_BYTES])(
  'recovers exactly %i bytes after a provider read failure', async size => {
    const file = documentFile(size);
    const expected = Buffer.from(await file.arrayBuffer());
    const retry = jest.spyOn(file, 'arrayBuffer');
    const encoded = await readInlineChatFile(file, new AbortController().signal);
    expect(Buffer.from(encoded, 'base64').equals(expected)).toBe(true);
    expect(retry).toHaveBeenCalledTimes(1);
  },
);

it.each(['', 'AAEC', '!!!!AA=='])('retries a missing, short or malformed data URL (%s)', async data => {
  read.mockImplementation((reader: Reader) => {
    reader.result = 'data:application/pdf;base64,' + data;
    reader.onload();
  });
  await expect(readInlineChatFile(documentFile(), new AbortController().signal)).resolves.toBe('AAECAw==');
});

it.each([0, MAX_INLINE_DOCUMENT_BYTES + 1])('rejects size %i before either read', async size => {
  const file = documentFile(size);
  const retry = jest.spyOn(file, 'arrayBuffer');
  await expect(readInlineChatFile(file, new AbortController().signal)).rejects.toThrow('Invalid inline size');
  expect(read).not.toHaveBeenCalled();
  expect(retry).not.toHaveBeenCalled();
});

it('rejects a partial fallback read', async () => {
  const file = documentFile();
  jest.spyOn(file, 'arrayBuffer').mockResolvedValue(new ArrayBuffer(2));
  await expect(readInlineChatFile(file, new AbortController().signal)).rejects.toThrow('Incomplete');
});

it('respects a provider access denial without retrying', async () => {
  const file = documentFile();
  const retry = jest.spyOn(file, 'arrayBuffer');
  read.mockImplementation(() => { throw new DOMException('Denied', 'SecurityError'); });
  await expect(readInlineChatFile(file, new AbortController().signal)).rejects.toMatchObject({ name: 'SecurityError' });
  expect(retry).not.toHaveBeenCalled();
});

it('cancels a pending data URL without starting the fallback', async () => {
  const controller = new AbortController();
  const file = documentFile();
  const retry = jest.spyOn(file, 'arrayBuffer');
  read.mockImplementation(() => {});
  const result = readInlineChatFile(file, controller.signal);
  controller.abort();
  await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  expect(retry).not.toHaveBeenCalled();
});

it('discards a fallback read that finishes after removal', async () => {
  const controller = new AbortController();
  const file = documentFile();
  jest.spyOn(file, 'arrayBuffer').mockImplementation(async () => {
    controller.abort();
    return new ArrayBuffer(file.size);
  });
  await expect(readInlineChatFile(file, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
});
