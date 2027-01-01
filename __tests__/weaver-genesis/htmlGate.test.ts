import { dispatchGeneration } from '@/lib/ucol/routing/dispatchGeneration';
import { saveGeneration } from '@/lib/media/saveGeneration';
import { generateHtml } from '@/lib/ucol/routing/htmlGenerator';

jest.mock('@/lib/media/saveGeneration', () => ({ saveGeneration: jest.fn() }));
jest.mock('@/lib/ucol/routing/htmlGenerator', () => ({ generateHtml: jest.fn() }));
jest.mock('@/app/api/image/route', () => ({ POST: jest.fn() }));
jest.mock('@/app/api/music/route', () => ({ POST: jest.fn() }));
jest.mock('@/app/api/video/route', () => ({ POST: jest.fn() }));
jest.mock('@/app/api/code-builder/stream/route', () => ({ GET: jest.fn() }));

const original = process.env;
afterEach(() => { process.env = original; });

test.each([undefined, 'false', 'true', '1'])('HTML is closed even with the old flag set to %s', async value => {
  process.env = { ...original };
  if (value === undefined) delete process.env.WVR_HTML_GENERATION_ENABLED;
  else process.env.WVR_HTML_GENERATION_ENABLED = value;
  const result = await dispatchGeneration(new Request('https://local.test/api/weaver/conversation', { method: 'POST' }),
    'conv-1', { format: 'html', prompt: 'a page' });
  expect(result.status).toBe(503);
  expect(result.headers.get('Cache-Control')).toBe('private, no-store');
  expect(generateHtml).not.toHaveBeenCalled();
  expect(saveGeneration).not.toHaveBeenCalled();
});
