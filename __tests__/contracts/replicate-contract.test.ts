import { compatiblePlans, mediaPlans } from '../../scripts/replicateContract';
import { models } from '@/lib/ucol/routing/adaptiveGeneration';

const plans = mediaPlans();
const clips = plans.filter(p => p.route === 'clip');
const ref = { $ref: '#/components/schemas/ratio' };
const ratio = { type: 'string', enum: ['16:9', '9:16'] };
const fields = {
  prompt: { type: 'string' }, duration: { type: 'integer', minimum: 4, maximum: 8 },
  generate_audio: { type: 'boolean' }, resolution: { type: 'string', enum: ['720p', '1080p'] },
  aspect_ratio: { allOf: [ref] },
};
const fixture = { Input: { required: ['prompt'], properties: fields }, ratio, Output: { type: 'string', format: 'uri' } };

test('provider validation covers every configured adapter', () => {
  expect(Object.values(models).map(model => plans.filter(p => p.model === model.id).length)).toEqual([56, 28, 12, 16, 1]);
  expect(compatiblePlans(fixture, clips)).toBe(true);
  expect(compatiblePlans(fixture, [])).toBe(false);
  expect(compatiblePlans(null, clips)).toBe(false);
  expect(compatiblePlans({ ...fixture, Output: { type: 'array', items: fixture.Output } }, clips)).toBe(false);
  expect(compatiblePlans({ ...fixture, Input: { required: ['image'], properties: fields } }, clips)).toBe(false);
});

test.each([
  { duration: { type: 'integer', maximum: 6 } }, { duration: { type: 'string' } },
  { aspect_ratio: { $ref: 'https://example.invalid' } }, { resolution: { type: 'string', enum: ['720p'] } },
  { generate_audio: undefined },
])('a changed input contract fails the check', change => {
  expect(compatiblePlans({ ...fixture, Input: { properties: { ...fields, ...change } } }, clips)).toBe(false);
});
