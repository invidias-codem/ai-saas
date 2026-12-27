import { load } from 'cheerio/slim';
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

// Parse XML as inert data. Only extract the text runs and cached values below.
// Bound both the tree size and the final output after shared string references.
async function readDocument(member: JSZip.JSZipObject, budget: { remaining: number }) {
  const xml = await readXml(member, budget);
  if (/<!DOCTYPE|<!ENTITY/i.test(xml) || (xml.match(/</g)?.length ?? 0) > 150000) throw invalid();
  return load(xml, { xml: true }, false);
}

export async function extractOfficeText(bytes: Buffer) {
  const zip = await JSZip.loadAsync(bytes).catch(() => { throw invalid(); });
  const files = zip.file(/^(?:word\/document\.xml|ppt\/slides\/slide\d+\.xml|xl\/worksheets\/sheet\d+\.xml)$/);
  if (!files.length || files.length > 100) throw invalid();
  const budget = { remaining: MAX_XML };
  const strings = zip.file('xl/sharedStrings.xml');
  const shared: string[] = [];
  if (strings) {
    const $ = await readDocument(strings, budget);
    $('si').each((_, item) => { shared.push($(item).find('t').text()); });
  }
  let remaining = 120_000;
  const parts: string[] = [];
  const append = (value: string) => {
    remaining -= value.length;
    if (remaining < 0) throw invalid();
    if (value) parts.push(value);
  };
  for (const member of files.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))) {
    const $ = await readDocument(member, budget);
    if (member.name.startsWith('xl/')) {
      $('row').each((_, row) => {
        $(row).children('c').each((index, item) => {
          if (index) append('\t');
          const cell = $(item);
          const type = cell.attr('t');
          const value = cell.children('v').text().trim();
          if (type === 's') {
            if (!/^\d+$/.test(value) || shared[Number(value)] === undefined) throw invalid();
            append(shared[Number(value)]);
          } else {
            append(type === 'inlineStr' ? cell.children('is').find('t').text() : value);
          }
        });
        append('\n');
      });
    } else {
      $('w\\:p, a\\:p').each((_, paragraph) => {
        const line = $(paragraph).find('w\\:t, a\\:t').text().trim();
        if (line) append(line + '\n');
      });
    }
  }
  const text = parts.join('').trim();
  if (!text) throw invalid();
  return text;
}
