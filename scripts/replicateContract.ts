import { z } from 'zod';
import { adaptiveTask, planGeneration, type GenerationPlan } from '../lib/ucol/routing/adaptiveGeneration';

// Exercise the actual adapters. The inputs stay local and no prediction is submitted.
export function mediaPlans(): GenerationPlan[] {
  const plans: GenerationPlan[] = [];
  const add = (fields: object) => {
    const task = adaptiveTask.parse({ prompt: 'A lighthouse', ...fields });
    plans.push(planGeneration(task, { included: true, creditsPerDollar: 1 }));
  };
  for (const resolution of ['1:1', '16:9', '9:16', '3:4', '4:3', '2:3', '3:2']) {
    for (const design of ['auto', 'illustration', 'typography']) {
      for (const amount of ['1', '2', '3', '4']) add({ format: 'image', resolution, design, amount });
    }
  }
  for (const aspectRatio of ['9:16', '16:9']) {
    for (const format of ['gif', 'meme']) {
      for (const resolution of ['480p', '720p']) add({ format, aspectRatio, resolution });
    }
    for (const resolution of ['480p', '720p']) {
      // Schema-only JPEG prefix fixture. No user data or network calls.
      add({ format: 'gif', aspectRatio, resolution, image: 'data:image/jpeg;base64,/9j/2Q==' });
    }
    for (const resolution of ['720p', '1080p']) {
      for (const duration of resolution === '1080p' ? ['8'] : ['4', '6', '8']) {
        for (const audio of ['sound', 'silent']) add({ format: 'video', aspectRatio, resolution, duration, audio });
      }
    }
  }
  add({ format: 'music', duration: '30' });
  return plans;
}

const schema = z.object({
  Input: z.object({ required: z.array(z.string()).default([]), properties: z.record(z.unknown()) }),
  Output: z.unknown(),
}).catchall(z.unknown());
const link = z.object({ $ref: z.string().regex(/^#\/components\/schemas\/[\w.-]+$/) });
const alias = z.object({ allOf: z.tuple([link]) });
const scalar = z.object({
  type: z.enum(['integer', 'number', 'boolean', 'string']), enum: z.array(z.unknown()).optional(),
  minimum: z.number().optional(), maximum: z.number().optional(),
  minLength: z.number().optional(), maxLength: z.number().optional(),
});
const url = z.object({ type: z.literal('string'), format: z.literal('uri') });
const urls = z.object({ type: z.literal('array'), items: url });

// Check the scalar fields used by today's routes and the shape our URL adapters expect.
// Resolve only local component names. Never follow remote schema references.
export function compatiblePlans(components: unknown, plans: GenerationPlan[]): boolean {
  const parsed = schema.safeParse(components);
  if (!parsed.success || !plans.length) return false;
  const { Input, Output } = parsed.data;
  const props = new Map(Object.entries(Input.properties).map(([key, property]) => {
    const ref = link.safeParse(property).data ?? alias.safeParse(property).data?.allOf[0];
    const name = ref?.$ref.split('/').pop();
    return [key, scalar.safeParse(name ? parsed.data[name] : property).data];
  }));
  return plans.every(({ input, route }) => {
    if (!(route === 'flux' ? urls : url).safeParse(Output).success) return false;
    if (!Input.required.every(key => Object.hasOwn(input, key))) return false;
    return Object.entries(input).every(([key, value]) => {
      const spec = props.get(key);
      if (!spec || (spec.enum && !spec.enum.includes(value))) return false;
      if (spec.type === 'integer' ? !Number.isInteger(value) : typeof value !== spec.type) return false;
      if (typeof value === 'number') return value >= (spec.minimum ?? -Infinity) && value <= (spec.maximum ?? Infinity);
      if (typeof value === 'string') return value.length >= (spec.minLength ?? 0) && value.length <= (spec.maxLength ?? Infinity);
      return true;
    });
  });
}
