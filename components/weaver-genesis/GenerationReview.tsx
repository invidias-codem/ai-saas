'use client';

import { awaitWeaverResult, conversationEndpoint, operationHeaders } from '@/lib/ucol/routing/weaverTransport';
import { adaptiveRequest, adaptiveTask, planGeneration } from '@/lib/ucol/routing/adaptiveGeneration';
import { GenerationPricing } from './ThreadIdentity';
import { useContext, useEffect, useRef, useState, type FormEvent } from 'react';
import { formats, generationRequest, type Format } from '@/lib/ucol/routing/generation';
import type { MediaEnvelope } from '@/lib/media/envelope';
import {
  imageAmountOptions, imageResolutionOptions, imageModelOptions,
  videoResolutionOptions, videoDurationOptions, videoAspectRatioOptions, type MediaOption,
} from '@/components/media/config';
import { GifPhoto, useGifPhoto } from './GifPhoto';
import { readBuild } from './buildStream';

export type Draft = { prompt: string; format: Format; photo?: File };
const labels = { image: 'Image', video: 'Video', meme: 'Video meme', gif: 'GIF', code: 'Code Builder', music: 'Music' };
const imageUses = {
  'My own style': '',
  Work: 'Use a professional layout with a clear focal point and a clean composition.',
  Education: 'Show the main idea clearly with a simple, uncluttered illustration.',
  Fun: 'Use a playful composition with a surprising visual detail.',
};
const direction: Partial<Record<Format, string>> = {
  gif: 'Make a short, silent reaction with a seamless loop.',
  meme: 'Make a video meme with a quick setup and an expressive punchline.',
};

function initialOptions(format: Format, prompt: string): Record<string, string> {
  switch (format) {
    case 'image': return { design: 'auto', amount: '1', resolution: /\b(poster|flyer|invitation)\b/i.test(prompt) ? '3:4' : '1:1' };
    case 'music': return { duration: '30' };
    case 'gif':
    case 'meme': return { aspectRatio: '9:16', resolution: '480p' };
    case 'video': return { aspectRatio: '16:9', duration: '4', resolution: '720p', audio: 'sound' };
    case 'code': return {};
  }
}

const descriptions = {
  flux: 'Everyday image', poster: 'Text and layout', reaction: 'Silent reaction · about 5 seconds',
  clip: 'Cinematic video', music: 'Instrumental · 30 seconds',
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
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), [conversationId]);
  const pricing = useContext(GenerationPricing);
  const adaptive = !!pricing && format !== 'code';
  const [options, setOptions] = useState(() => initialOptions(draft.format, draft.prompt));
  const submission = useRef<{ key: string; id: string } | null>(null);
  const photo = useGifPhoto(draft.photo);
  const photoBlocked = format === 'gif' && (photo.pending || photo.failed);
  const photoInput = format === 'gif' && photo.image ? { image: photo.image } : {};
  const reaction = format === 'gif' || format === 'meme';
  const video = reaction || format === 'video';
  const guidance = format === 'image' ? imageUses[purpose] : direction[format];
  const finalPrompt = [prompt.trim(), guidance].filter(Boolean).join('\n');
  const reviewed = adaptiveTask.safeParse({ ...options, ...photoInput, format, prompt: finalPrompt });
  const plan = adaptive && pricing && pricing !== 'unavailable' && reviewed.success && prompt.trim()
    ? planGeneration(reviewed.data, pricing) : null;

  function select(name: string, title: string, values: MediaOption[]) {
    return <label>{title}
      <select name={name} value={options[name]} onChange={event => {
        const value = event.target.value;
        setOptions(previous => ({ ...previous, [name]: value,
          ...(format === 'video' && name === 'resolution' && value === '1080p' ? { duration: '8' } : {}),
        }));
        setError('');
      }}>
        {values.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>;
  }
  const limit = format === 'music' ? 1000 : 5000;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current || photoBlocked) return;
    if (navigator.onLine === false) {
      setError('Reconnect to generate media or code. Your request has not been submitted.');
      return;
    }
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    if (adaptive && !plan) return;
    if (plan && reviewed.success) {
      const key = JSON.stringify([conversationId, reviewed.data, plan.quote]);
      if (submission.current?.key !== key) submission.current = { key, id: crypto.randomUUID() };
    }
    const fullBuild = format === 'code' && fields.mode === 'full';
    const legacyGif = !adaptive && format === 'gif';
    if (fullBuild || legacyGif) {
      const key = JSON.stringify([conversationId, format, fields, photoInput, finalPrompt]);
      if (submission.current?.key !== key) submission.current = { key, id: crypto.randomUUID() };
    }
    const parsed = plan && reviewed.success
      ? adaptiveRequest.safeParse({ conversationId, confirmed: true, task: reviewed.data,
        quote: plan.quote, requestId: submission.current?.id })
      : generationRequest.safeParse({
      ...(fullBuild || legacyGif ? { requestId: submission.current?.id } : {}),
      conversationId, confirmed: true, task: { ...fields, ...photoInput, format, prompt: finalPrompt },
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
      const controller = new AbortController();
      active.current = controller;
      const submitted = await fetch(conversationEndpoint, {
        signal: controller.signal,
        method: 'POST', headers: { 'Content-Type': 'application/json', ...operationHeaders('generate') }, body: JSON.stringify(parsed.data),
      });
      const response = plan?.target === 'image' || fullBuild
        ? await awaitWeaverResult(submitted, conversationId, controller.signal, fullBuild ? 620 : 160) : submitted;
      if (!response.ok) {
        if (response.headers.get('X-Weaver-Access') === 'premium-required') upgrade();
        if (response.status === 400 || response.status === 402 || response.status === 429) submission.current = null;
        setError(response.status === 400 && photoInput.image ? 'Check the photo and GIF settings, then try again.' :
          response.status === 409 ? 'This request was submitted or the price changed. Check history before starting a new request.' :
          response.status === 402 ? 'You need more credits for this request.' :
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
          onClick={() => { if (item !== 'gif') photo.choose(); setFormat(item); setOptions(initialOptions(item, prompt)); setError(''); }}>{labels[item]}</button>)}
      </div>
      {format === 'gif' && <GifPhoto {...photo} />}
      <label>{photoInput.image ? 'How should the photo move?' : 'Description'}
        <textarea rows={3} autoFocus value={prompt} required placeholder={photoInput.image ? "Let the waves roll in and loop gently…" : "Tell me what you have in mind…"}
          onChange={e => setPrompt(e.target.value)} />
      </label>
      {context && !prompt.includes(context) && <button className="include-context" type="button"
        onClick={() => setPrompt(prompt.trim() + '\n\n' + context)}>+ Include last exchange for review</button>}
      {format === 'image' && guidance && <p>{guidance}</p>}
      {direction[format] && <p>{direction[format]} Wan creates about 5 seconds of silent video. Export MP4 or a looping GIF after rendering.</p>}
      <div key={format} className="review-fields">
        {format === 'image' && <>
          <label>Use case
            <select value={purpose} onChange={event => setPurpose(event.target.value as keyof typeof imageUses)}>
              {Object.keys(imageUses).map(option => <option key={option}>{option}</option>)}
            </select>
          </label>
          {adaptive ? <>
            {select('resolution', 'Shape', imageResolutionOptions)}
            {select('amount', 'Images', imageAmountOptions)}
            {select('design', 'Focus', [
              { value: 'auto', label: 'Auto' }, { value: 'illustration', label: 'Illustration' },
              { value: 'typography', label: 'Text and layout' },
            ])}
          </> : <>
            <Choice title="Shape" name="resolution" options={imageResolutionOptions}
              initial={/\b(poster|flyer)\b/i.test(prompt) ? '3:4' : '1:1'} />
            <Choice title="Images" name="amount" options={imageAmountOptions} />
            <Choice title="Model" name="model" options={imageModelOptions} />
          </>}
        </>}
        {(adaptive || reaction) && video && <>
          {select('aspectRatio', 'Shape', videoAspectRatioOptions.filter(item => item.value !== '1:1'))}
          {format === 'video' ? <>
            {select('resolution', 'Quality', videoResolutionOptions)}
            {select('duration', 'Length', videoDurationOptions.filter(item => options.resolution !== '1080p' || item.value === '8'))}
            {select('audio', 'Audio', [{ value: 'sound', label: 'With sound' }, { value: 'silent', label: 'Silent' }])}
          </> : select('resolution', 'Quality', [{ value: '480p', label: '480p' }, { value: '720p', label: '720p' }])}
        </>}
        {!adaptive && format === 'video' && <>
          <Choice title="Shape" name="aspectRatio" options={videoAspectRatioOptions} initial="16:9" />
          <Choice title="Length" name="duration" options={videoDurationOptions} />
          <Choice title="Quality" name="resolution" options={videoResolutionOptions} />
        </>}
        {!adaptive && format === 'music' && <Choice title="Length" name="duration"
          options={['8', '15', '30'].map(value => ({ value, label: value + ' seconds' }))} />}
        {format === 'code' && <Choice title="Build mode" name="mode"
          options={[{ value: 'fast', label: 'Fast · single pass' }, { value: 'full', label: 'Full · review loop' }]} />}
      </div>
      {adaptive && <p role="status" aria-live="polite">
        {pricing === 'unavailable' ? 'Generation pricing is unavailable. Please try later.' :
          plan ? <>{descriptions[plan.route]} · {plan.quote.credits === 0 ? 'Included with your plan'
            : plan.quote.credits + (plan.quote.credits === 1 ? ' credit' : ' credits')}</>
          : !prompt.trim() ? 'Enter a description to see your cost.' : 'Check your settings and description length.'}
      </p>}
      {pending && (video || format === 'code' || format === 'music' || plan?.target === 'image') && (
        <p role="status">Creating this can take longer than a chat reply. You only need to submit once.</p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="review-actions">
        {!draft.photo && draft.prompt.trim() && <button type="button" onClick={chatOnly}>Send original as chat</button>}
        <button className="confirm" type="submit" disabled={!prompt.trim() || photoBlocked || (adaptive && !plan)}>
          {pending ? 'Creating…' : 'Generate ' + labels[format]}
        </button>
      </div>
    </fieldset>
  </form>;
}
