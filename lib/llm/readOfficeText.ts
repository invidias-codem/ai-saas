import JSZip from 'jszip';
import { ValidationError } from '@/lib/security/inputValidation';

// Read only text-bearing Office XML members in memory. Never follow relationships,
// run macros, extract archive paths to disk or inflate unbounded members.
const invalid = () => new ValidationError('Unsupported or oversized Office file. Export a copy as PDF or CSV.');
const MAX_XML = 4 * 1024 * 1024;
function readXml(member: JSZip.JSZipObject, budget: { remaining: number }): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    const stream = member.nodeStream('nodebuffer');
    stream.on('data', (chunk: Buffer) => {
      budget.remaining -= chunk.length;
      if (budget.remaining < 0) { stream.pause(); reject(invalid()); return; }
      chunks.push(chunk);
    }).on('error', () => reject(invalid())).on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

function plain(xml: string) {
  return xml.replace(/<[^<>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();
}

export async function extractOfficeText(bytes: Buffer) {
  const zip = await JSZip.loadAsync(bytes).catch(() => { throw invalid(); });
  const files = zip.file(/^(?:word\/document\.xml|ppt\/slides\/slide\d+\.xml|xl\/worksheets\/sheet\d+\.xml)$/);
  if (!files.length || files.length > 100) throw invalid();
  const budget = { remaining: MAX_XML };
  const strings = zip.file('xl/sharedStrings.xml');
  const shared = strings ? (await readXml(strings, budget)).split('</si>').map(plain) : [];
  const lines: string[] = [];
  for (const member of files.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))) {
    const xml = await readXml(member, budget);
    if (member.name.startsWith('xl/')) {
      for (const row of xml.split('</row>')) {
        const cells: string[] = [];
        for (const item of row.split('</c>')) {
          const cell = item.match(/<c\b([^<>]*)>([\s\S]*)$/);
          if (!cell) continue;
          const value = plain(cell[2].split('</f>').at(-1) ?? '');
          cells.push(/\bt="s"/.test(cell[1]) ? shared[Number(value)] ?? '' : value);
        }
        if (cells.length) lines.push(cells.join('\t'));
      }
    } else {
      for (const paragraph of xml.split(/<\/(?:w|a):p>/)) {
        const line = plain(paragraph);
        if (line) lines.push(line);
      }
    }
  }
  const text = lines.join('\n').trim();
  if (!text) throw invalid();
  return text;
}
