import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const directory = join(process.cwd(), 'supabase', 'migrations');
const files = readdirSync(directory).filter(file => file.endsWith('.sql'));

// Supabase records versions independently of descriptive filenames.
// A VDI migration once masked the video migration in production.
test('the video migration has its own ledger version', () => {
  const video = files.filter(file => /^\d+_video_artifacts\.sql$/.test(file));
  expect(video).toHaveLength(1);
  const [version] = video[0].split('_');
  expect(files.filter(file => file.startsWith(version + '_'))).toEqual(video);
  expect(files.filter(file => file.startsWith('20261014000000_'))).toEqual([
    '20261014000000_vdi_remediation_operations.sql',
  ]);
});

test('the deployed video migration reserves jobs per owner and keeps MP4s private', () => {
  const sql = readFileSync(join(directory, '20261216110925_video_artifacts.sql'), 'utf8');
  expect(sql).toMatch(/CREATE TABLE public\.video_generation_jobs\s*\(/i);
  expect(sql).toMatch(/UNIQUE\s*\(user_id,\s*operation_key\)/i);
  expect(sql).toMatch(/ALTER TABLE public\.video_generation_jobs ENABLE ROW LEVEL SECURITY/i);
  expect(sql).toContain("user_id = (auth.jwt() ->> 'sub')");
  expect(sql).toContain("'video-artifacts', 'video-artifacts', false, 52428800, ARRAY['video/mp4']");
});
