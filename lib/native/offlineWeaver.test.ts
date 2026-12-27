import { answerOffline, registerOfflineWeaver, type LocalWeaver } from './offlineWeaver';

const scope = { userId: 'user', workspaceId: 'workspace', conversationId: 'thread' };
const signal = new AbortController().signal;
let remove: (() => void) | undefined;
afterEach(() => { remove?.(); jest.restoreAllMocks(); });

it('keeps the draft when no genuine bundle is registered and never contacts a provider', async () => {
  const http = jest.spyOn(global, 'fetch');
  await expect(answerOffline(scope, 'private', [], signal)).rejects.toThrow(/isn’t installed/);
  expect(() => registerOfflineWeaver({ family: 'Other', revision: 'test' } as unknown as LocalWeaver)).toThrow();
  expect(http).not.toHaveBeenCalled();
});

it('separates local history, scopes each request and displays only complete local text', async () => {
  const http = jest.spyOn(global, 'fetch');
  const generate = jest.fn().mockResolvedValueOnce({ text: 'answer', complete: true })
    .mockResolvedValueOnce({ text: 'partial', complete: false });
  remove = registerOfflineWeaver({ family: 'Weaver', revision: 'test', generate });
  await expect(answerOffline({ ...scope, workspaceId: '' }, 'private', [], signal)).rejects.toThrow();
  const turn = await answerOffline(scope, 'private', [], signal);
  expect(turn).toEqual({ prompt: 'private', answer: 'answer', revision: 'test' });
  expect(generate).toHaveBeenCalledWith({ ...scope, history: [], prompt: 'private', signal: expect.any(AbortSignal) });
  await expect(answerOffline(scope, 'again', [turn], signal)).rejects.toThrow(/draft/);
  expect(generate).toHaveBeenCalledTimes(2);
  expect(http).not.toHaveBeenCalled();
});

it('stops local generation on navigation even when a runtime does not cooperate', async () => {
  const controller = new AbortController();
  remove = registerOfflineWeaver({ family: 'Weaver', revision: 'test', generate: () => new Promise(() => {}) });
  const result = answerOffline(scope, 'private', [], controller.signal);
  controller.abort();
  await expect(result).rejects.toThrow(/draft/);
});
