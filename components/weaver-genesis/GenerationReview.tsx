'use client';

import { conversationEndpoint, operationHeaders } from '@/lib/ucol/routing/weaverTransport';
import { useRef, useState, type FormEvent } from 'react';
import { formats, generationRequest, type Format } from '@/lib/ucol/routing/generation';
import type { MediaEnvelope } from '@/lib/media/envelope';
import {
  imageAmountOptions, imageResolutionOptions, imageModelOptions,
  videoResolutionOptions, videoDurationOptions, videoAspectRatioOptions, type MediaOption,
} from '@/components/media/config';
import { readBuild } from './buildStream';

export type Draft = { prompt: string; format: Format };
const labels = { image: 'Image', video: 'Video', meme: 'Video meme', gif: 'GIF', code: 'Code Builder', music: 'Music' };
const imageUses = {
  'My own style': '',
  Work: 'Use a professional layout with a clear focal point and room for a headline.',
  Education: 'Show the main idea clearly with a simple, uncluttered illustration.',
  Fun: 'Use a playful composition with a surprising visual detail.',
};
const direction: Partial<Record<Format, string>> = {
  gif: 'Make a short, silent reaction with a seamless loop.',
  meme: 'Make a video meme with a quick setup and an expressive punchline.',
};

function Choice({ name, title, options, initial }: {
  name: string; title: string; options: MediaOption[]; initial?: string;
}) {
  return <label>{title}
    <select name={name} defaultValue={initial}>
      {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  </label>;
}

export function GenerationReview({ draft, context, conversationId, setBusy, upgrade, close, chatOnly, complete }: {
  draft: Draft;
  context: string;
  conversationId: string;
  setBusy: (busy: boolean) => void;
  upgrade: () => void;
  close: () => void;
  chatOnly: () => void;
  complete: (prompt: string, text: string, media?: MediaEnvelope[]) => void;
}) {
  const [format, setFormat] = useState(draft.format);
  const [prompt, setPrompt] = useState(draft.prompt.replace(/^\/(image|gif|meme|video|music|code)\s*/i, ''));
  const [purpose, setPurpose] = useState<keyof typeof imageUses>(() => {
    if (/\b(office|team|work|company|job|client|business)\b/i.test(draft.prompt)) return 'Work';
    if (/\b(learning|education|classroom|lesson|school)\b/i.test(draft.prompt)) return 'Education';
    if (/\b(fun|playful|joke|funny)\b/i.test(draft.prompt)) return 'Fun';
    return 'My own style';
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [archive, setArchive] = useState<Blob>();
  const locked = useRef(false);
  const video = format === 'gif' || format === 'meme' || format === 'video';
  const guidance = format === 'image' ? imageUses[purpose] : direction[format];
  const finalPrompt = [prompt.trim(), guidance].filter(Boolean).join('\n');
  const limit = format === 'music' ? 1000 : 5000;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const parsed = generationRequest.safeParse({
      conversationId, confirmed: true, task: { ...fields, format, prompt: finalPrompt },
    });
    if (!parsed.success || !prompt.trim()) {
      setError('Check your settings and enter a description of up to ' + limit + ' characters.');
      return;
    }
    locked.current = true;
    setBusy(true);
    setPending(true);
    setError('');
    try {
      const response = await fetch(conversationEndpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...operationHeaders('generate') }, body: JSON.stringify(parsed.data),
      });
      if (!response.ok) {
        if (response.headers.get('X-Weaver-Access') === 'premium-required') upgrade();
        setError(response.status === 402 ? 'You need more credits for this request.' :
          response.status === 429 ? 'Too many requests. Wait a moment and try again.' :
          response.status === 403 ? 'Your plan does not allow this request.' :
          'Could not verify this request. Check your history before trying again.');
        return;
      }
      if (format === 'code') {
        const files = await readBuild(response);
        const JSZip = (await import('jszip')).default;
        const zip = new JSZip();
        for (const [path, content] of files) zip.file(path, content);
        setArchive(await zip.generateAsync({ type: 'blob' }));
        return;
      }
      const result = await response.json();
      complete(finalPrompt, result.summary + (result.saved ? '' : ' Save this result now. History could not be updated.'), [result.media]);
    } catch {
      setError('The response was interrupted. Check your history before trying again.');
    } finally {
      setPending(false);
      setBusy(false);
      locked.current = false;
    }
  }

  if (archive) return <section className="generation-review">
    <h2>Project ready</h2>
    <p>Download the files before leaving. This build is only available here.</p>
    <div className="review-actions">
      <button onClick={() => complete(finalPrompt, 'Built your project for download in this session.')}>Done</button>
      <button className="confirm" onClick={() => {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(archive);
        link.download = 'weaver-project.zip';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      }}>Download ZIP</button>
    </div>
  </section>;

  return <form className="generation-review" onSubmit={submit} aria-label="Review generation">
    <fieldset disabled={pending}>
      <div className="review-actions">
        <h2>What should we make?</h2>
        <button type="button" onClick={close}>Cancel</button>
      </div>
      <div className="review-options">
        {formats.map(item => <button key={item} type="button" aria-pressed={item === format}
          onClick={() => { setFormat(item); setError(''); }}>{labels[item]}</button>)}
      </div>
      <label>Description
        <textarea rows={3} autoFocus value={prompt} required placeholder="Tell me what you have in mind…"
          onChange={e => setPrompt(e.target.value)} />
      </label>
      {context && !prompt.includes(context) && <button className="include-context" type="button"
        onClick={() => setPrompt(prompt.trim() + '\n\n' + context)}>+ Include last exchange for review</button>}
      {format === 'image' && guidance && <p>{guidance}</p>}
      {direction[format] && <p>{direction[format]} Export MP4 or a looping GIF after rendering.</p>}
      <div key={format} className="review-fields">
        {format === 'image' && <>
          <label>Use case
            <select value={purpose} onChange={event => setPurpose(event.target.value as keyof typeof imageUses)}>
              {Object.keys(imageUses).map(option => <option key={option}>{option}</option>)}
            </select>
          </label>
          <Choice title="Shape" name="resolution" options={imageResolutionOptions}
            initial={/\b(poster|flyer)\b/i.test(prompt) ? '3:4' : '1:1'} />
          <Choice title="Images" name="amount" options={imageAmountOptions} />
          <Choice title="Model" name="model" options={imageModelOptions} />
        </>}
        {video && <>
          <Choice title="Shape" name="aspectRatio" options={videoAspectRatioOptions} initial={format === 'video' ? '16:9' : '9:16'} />
          <Choice title="Length" name="duration" options={videoDurationOptions} />
          <Choice title="Quality" name="resolution" options={videoResolutionOptions} />
        </>}
        {format === 'music' && <Choice title="Length" name="duration"
          options={['8', '15', '30'].map(value => ({ value, label: value + ' seconds' }))} />}
        {format === 'code' && <Choice title="Build mode" name="mode"
          options={[{ value: 'fast', label: 'Fast · single pass' }, { value: 'full', label: 'Full · review loop' }]} />}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="review-actions">
        {draft.prompt.trim() && <button type="button" onClick={chatOnly}>Send original as chat</button>}
        <button className="confirm" type="submit" disabled={!prompt.trim()}>
          {pending ? 'Creating…' : 'Generate ' + labels[format]}
        </button>
      </div>
    </fieldset>
  </form>;
}
