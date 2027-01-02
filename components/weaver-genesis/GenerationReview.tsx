'use client';

import { adaptiveRequest, adaptiveTask, planGeneration } from '@/lib/ucol/routing/adaptiveGeneration';
import { GenerationPricing } from './ThreadIdentity';
import { useContext, useEffect, useRef, useState, type FormEvent } from 'react';
import { formats, generationRequest, suggestFormat, type Format } from '@/lib/ucol/routing/generation';
import type { MediaEnvelope } from '@/lib/media/envelope';
import {
  imageAmountOptions, imageResolutionOptions, imageModelOptions,
  videoResolutionOptions, videoDurationOptions, videoAspectRatioOptions, type MediaOption,
} from '@/components/media/config';
import { GifPhoto, useGifPhoto } from './GifPhoto';
import { deliverGeneration, type BuildReference } from './deliverGeneration';
import { labels, imageUses, direction, initialOptions, defaultPurpose } from '@/lib/ucol/routing/chatGeneration';

export type Draft = { prompt: string; format: Format; photo?: File; options?: Record<string, string>; reason?: string };
export function ProjectReady({ archive, done }: { archive: Blob; done: () => void }) {
  return <section className="generation-review">
    <h2>Project ready</h2>
    <p>Download the files before leaving. This build is only available here.</p>
    <div className="review-actions">
      <button onClick={done}>Done</button>
      <button className="confirm" onClick={() => {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(archive);
        link.download = 'weaver-project.zip';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      }}>Download ZIP</button>
    </div>
  </section>;
}

const descriptions = {
  flux: 'Everyday image', poster: 'Text and layout', reaction: 'Silent reaction · about 5 seconds',
  clip: 'Cinematic video', music: 'Instrumental · 30 seconds',
};

function Choice({ name, title, options, initial }: { name: string; title: string; options: MediaOption[]; initial?: string }) {
  return <label>{title}
    <select name={name} defaultValue={initial}>
      {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  </label>;
}

export function GenerationReview({ draft, context, conversationId, setBusy, upgrade, close, chatOnly, complete, onQueued }: {
  draft: Draft;
  context: string;
  conversationId: string;
  setBusy: (busy: boolean) => void;
  upgrade: () => void;
  close: () => void;
  chatOnly: () => void;
  onQueued: (reference: BuildReference) => void;
  complete: (prompt: string, text: string, media?: MediaEnvelope[]) => void;
}) {
  const [format, setFormat] = useState(draft.format);
  const [prompt, setPrompt] = useState(draft.prompt.replace(/^\/(image|gif|meme|video|music|code|html)\s*/i, ''));
  // The user can select Code Builder before describing the requested file.
  const [zipAccepted, setZipAccepted] = useState(false);
  const htmlConflict = format === 'code' && (
    suggestFormat(prompt) === 'html' || /\bhtml\b/i.test(prompt) || draft.format === 'html'
  );
  const blockedFormat = format === 'html' || (htmlConflict && !zipAccepted);
  const [purpose, setPurpose] = useState(() => defaultPurpose(draft.prompt));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [archive, setArchive] = useState<Blob>();
  const locked = useRef(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), [conversationId]);
  const pricing = useContext(GenerationPricing);
  const adaptive = !!pricing && format !== 'code' && format !== 'html';
  const [options, setOptions] = useState(() => draft.options ?? initialOptions(draft.format, draft.prompt, adaptive));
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
    if (blockedFormat || locked.current || photoBlocked) return;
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
      const result = await deliverGeneration(parsed.data, controller.signal);
      if (controller.signal.aborted) return;
      if (result.kind === 'error') {
        if (result.upgrade) upgrade();
        if ([400, 402, 429].includes(result.status)) submission.current = null;
        setError(result.error);
      } else if (result.kind === 'queued') {
        onQueued(result.reference);
        complete(finalPrompt, 'Full build queued. You can keep chatting while it runs.');
      } else if (result.kind === 'code') setArchive(result.archive);
      else complete(finalPrompt, result.summary, [result.media]);
    } catch {
      setError('The response was interrupted. Check your history before trying again.');
    } finally {
      setPending(false);
      setBusy(false);
      locked.current = false;
    }
  }

  if (archive) return <ProjectReady archive={archive}
    done={() => complete(finalPrompt, 'Built your project for download in this session.')} />;

  return <form className="generation-review" onSubmit={submit} aria-label="Review generation">
    <fieldset disabled={pending}>
      <div className="review-actions">
        <h2>What should we make?</h2>
        <button type="button" onClick={close}>Cancel</button>
      </div>
      {format === 'html' ? <p role="status">Standalone HTML is unavailable. Code Builder creates a ZIP project.</p> :
        draft.reason && draft.format === format && <p role="status">{draft.reason}</p>}
      <div className="review-options">
        {formats.map(item => <button key={item} type="button" aria-pressed={item === format}
          onClick={() => { if (item !== 'gif') photo.choose(); setZipAccepted(false); setFormat(item); setOptions(initialOptions(item, prompt, !!pricing && item !== 'code')); setError(''); }}>{labels[item]}</button>)}
      </div>
      {format === 'gif' && <GifPhoto {...photo} />}
      <label>{photoInput.image ? 'How should the photo move?' : 'Description'}
        <textarea rows={3} autoFocus value={prompt} required placeholder={photoInput.image ? "Let the waves roll in and loop gently…" : "Tell me what you have in mind…"}
          onChange={e => { setZipAccepted(false); setPrompt(e.target.value); }} />
      </label>
      {htmlConflict && <div>
        <p role="status">Standalone HTML is unavailable. Code Builder creates a ZIP project.</p>
        <label><input type="checkbox" checked={zipAccepted} onChange={e => setZipAccepted(e.target.checked)} />
          I want a ZIP project instead.</label>
      </div>}
      {context && !prompt.includes(context) && <button className="include-context" type="button"
        onClick={() => { setZipAccepted(false); setPrompt(prompt.trim() + '\n\n' + context); }}>+ Include last exchange for review</button>}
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
              initial={options.resolution} />
            <Choice title="Images" name="amount" options={imageAmountOptions} initial={options.amount} />
            <Choice title="Model" name="model" options={imageModelOptions} initial={options.model} />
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
          <Choice title="Shape" name="aspectRatio" options={videoAspectRatioOptions} initial={options.aspectRatio} />
          <Choice title="Length" name="duration" options={videoDurationOptions} initial={options.duration} />
          <Choice title="Quality" name="resolution" options={videoResolutionOptions} initial={options.resolution} />
        </>}
        {!adaptive && format === 'music' && <Choice title="Length" name="duration" initial={options.duration}
          options={['8', '15', '30'].map(value => ({ value, label: value + ' seconds' }))} />}
        {format === 'code' && <Choice title="Build mode" name="mode" initial={options.mode}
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
        <button className="confirm" type="submit" disabled={blockedFormat || !prompt.trim() || photoBlocked || (adaptive && !plan)}>
          {pending ? 'Creating…' : format === 'code' ? 'Build ZIP project' : 'Generate ' + labels[format]}
        </button>
      </div>
    </fieldset>
  </form>;
}
