import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Composer } from '@/components/chat/Composer';
import { proposeGeneration } from '@/lib/ucol/routing/chatGeneration';

jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
jest.mock('@/components/documents/NeuralArchivalUploader', () => ({ NeuralArchivalUploader: () => null }));
jest.mock('@/components/chat/FileAttachmentPanel', () => ({ FileAttachmentPanel: () => null }));
jest.mock('@/components/weaver-genesis/NoteTools', () => ({ DeviceNotes: () => null }));
let mockKey: (event: object) => void;
jest.mock('@/components/ui/textarea', () => ({
  Textarea: ({ onKeyDown }: { onKeyDown: typeof mockKey }) => { mockKey = onKeyDown; return null; },
}));

function render(prompt: string, included = false, busy = false) {
  const confirm = jest.fn();
  const send = jest.fn();
  const proposal = proposeGeneration(prompt, { creditsPerDollar: 100, included });
  const noop = jest.fn();
  const html = renderToStaticMarkup(<Composer userInput={prompt} workspaceId={null}
    loading={busy} agentMode={undefined} swarmSuggestion="" selectedFiles={[]} previewFileId={null}
    fileInputRef={{ current: null }} uploadedDocs={[]} setUploadedDocs={noop}
    handleInputChange={noop} handleSendMessage={send} handleKeyPress={send} handleFileChange={noop}
    attachFiles={noop} togglePreview={noop} removeFile={noop} retryFile={noop}
    useLocalNote={noop} create={noop} archivalEnabled={false}
    generationStatus={busy ? 'Creating a poster…' : undefined}
    generation={proposal?.kind === 'ready' && !busy ? { proposal, confirm, chat: noop } : undefined} />);
  const enter = (repeat = false) => mockKey({ key: 'Enter', repeat, nativeEvent: {}, preventDefault: noop });
  return { enter, html, confirm, send };
}

test('the paid action names the output and cost, and Enter cannot buy or send chat', () => {
  const { html, confirm, send, enter } = render('Generate two vertical posters for Sky');
  expect(html).toContain('Generate 2 images · 6 credits');
  expect(html).toContain('9:16');
  expect(html).toContain('Chat only');
  expect(html).toContain('Create media or code');
  expect(html).not.toContain('aria-label="Send message"');
  enter();
  expect(confirm).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

test('included generation accepts one Enter, ignores repeat and keeps ordinary chat separate', () => {
  const included = render('Make a GIF of an otter', true);
  expect(included.html).toContain('Generate GIF · Included');
  included.enter();
  included.enter(true);
  expect(included.confirm).toHaveBeenCalledTimes(1);
  expect(included.send).not.toHaveBeenCalled();
  const chat = render('How do you make a GIF?');
  expect(chat.html).toContain('aria-label="Send message"');
  chat.enter();
  expect(chat.send).toHaveBeenCalledTimes(1);
  expect(chat.confirm).not.toHaveBeenCalled();
});

test('pending status prevents a second send', () => {
  const busy = render('Generate a poster', true, true);
  expect(busy.html).toContain('role="status"');
  busy.enter();
  expect(busy.confirm).not.toHaveBeenCalled();
  expect(busy.send).not.toHaveBeenCalled();
});
