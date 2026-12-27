import JSZip from 'jszip';
import { prepareAttachments } from './prepareAttachments';

jest.mock('@/lib/gcp/storage', () => ({ getStorageProjectId: () => 'project' }));
const file = (bytes: Buffer, name = 'data.xyz') => ({
  mimeType: 'application/octet-stream', name, base64Data: bytes.toString('base64'),
});
test.each(['notes', 'file.custom', 'report.csv', 'test.ts', 'texto.ç', 'messages.json'])('reads UTF-8 independent of extension %s', async name => {
  expect(await prepareAttachments([file(Buffer.from('Olá, 世界'), name)], 'a')).toEqual({
    text: 'Olá, 世界', media: [], requiresGemini: false,
  });
});
test('does not pass arbitrary binary, ambiguous input or foreign objects to a model', async () => {
  await expect(prepareAttachments([file(Buffer.from([0, 255, 0]))], 'a')).rejects.toThrow(/binary/);
  const ref = { mimeType: 'image/png', fileUri: 'gs://genie-uploads-project/b/upload/image.png' };
  await expect(prepareAttachments([ref], 'a')).rejects.toThrow(/unavailable/);
  await expect(prepareAttachments([{ ...ref, base64Data: 'YQ==' }], 'a')).rejects.toThrow(/single/);
});
test('preserves original HEIC bytes for a capable model', async () => {
  const heic = { ...file(Buffer.from('test')), mimeType: 'image/heic' };
  expect(await prepareAttachments([heic], 'a')).toMatchObject({ requiresGemini: true, media: [heic] });
});
test.each([
  ['word/document.xml', '<w:p><w:t>Title</w:t></w:p>'],
  ['ppt/slides/slide1.xml', '<a:p><a:t>Title</a:t></a:p>'],
  ['xl/worksheets/sheet1.xml', '<row><c t="s"><v>0</v></c></row>'],
])('extracts text from %s without external resources', async (member, xml) => {
  const zip = new JSZip().file(member, xml).file('xl/sharedStrings.xml', '<si><t>Title</t></si>');
  const result = await prepareAttachments([file(await zip.generateAsync({ type: 'nodebuffer' }))], 'a');
  expect(result.text).toBe('Title');
});
test('caps expansion even on a small compressed Office input', async () => {
  const zip = new JSZip().file('word/document.xml', 'x'.repeat(4 * 1024 * 1024 + 1));
  const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  await expect(prepareAttachments([file(bytes)], 'a')).rejects.toThrow(/oversized/);
});
