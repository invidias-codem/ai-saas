import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';

describe('WEX service worker containment', () => {
  test.each(['sw-memory-center.js', 'sw-telemetry.js'])(
    '%s activation claims clients without deleting origin caches',
    async (name) => {
      const handlers = new Map<string, (event: { waitUntil: (work: Promise<unknown>) => void }) => void>();
      const claim = jest.fn(async () => {});
      const keys = jest.fn(async () => ['unrelated-cache', 'lattice-os-cache-v1']);
      const remove = jest.fn(async (_name: string) => true);
      runInNewContext(readFileSync(resolve('public', name), 'utf8'), {
        self: {
          addEventListener: (type: string, listener: (event: { waitUntil: (work: Promise<unknown>) => void }) => void) => handlers.set(type, listener),
          clients: { claim },
        },
        caches: { keys, delete: remove },
      });
      const activate = handlers.get('activate');
      expect(activate).toBeDefined();
      const work: Promise<unknown>[] = [];
      activate!({ waitUntil: task => { work.push(task); } });
      await Promise.all(work);
      expect(claim).toHaveBeenCalledTimes(1);
      expect(keys).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
    },
  );
});
