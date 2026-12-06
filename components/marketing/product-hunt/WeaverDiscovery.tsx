'use client';

import { useEffect, useRef, useState } from 'react';
import { InstallButton } from '@/components/install/install-provider';
import { EVENTS, PALETTE, SHAPES, STYLES, hapticCue, newProfile, parseProfile, seedFromBytes, serialize, soundWav, waveform, type Gesture, type Profile } from '@/lib/weaver/personalization';

const STORAGE = 'lattice.weaver.cosmetic.v1';
const labels: Record<Gesture, string> = {
  touch: 'A little hello.', explore: 'A new rhythm.', sense: 'Touch received. No sensors active.',
  play: 'A moment of motion.', reframe: 'A different pattern.',
};
const controls = [
  ['explore', 'Explore', '✳', 'New patterns'], ['sense', 'Sense', '⌁', 'Touch only'],
  ['play', 'Play', '∞', 'Motion'], ['reframe', 'Reframe', '◈', 'Change rhythm'],
] as const;
const button = 'min-h-11 rounded-xl border border-[#617968] bg-[#17251D] px-3 py-2 text-sm font-medium text-[#F2EFE5] hover:bg-[#284234] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#83B998] disabled:opacity-50';
const field = 'min-h-11 w-full rounded-lg border border-[#617968] bg-[#0D1511] px-3 py-2 text-[#F2EFE5] focus-visible:outline-2 focus-visible:outline-[#83B998]';

export function WeaverDiscovery() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [studio, setStudio] = useState(false);
  const [activity, setActivity] = useState<Gesture | null>(null);
  const [status, setStatus] = useState('Ready to discover.');
  const [storageStatus, setStorageStatus] = useState('');
  const [pending, setPending] = useState<Profile | null>(null);
  const [feedback, setFeedback] = useState('');
  const current = useRef<Profile | null>(null);
  const persistent = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const down = useRef<{id:number; x:number; y:number; t:number} | null>(null);
  const audio = useRef<{ element: HTMLAudioElement; url:string } | null>(null);
  const lastFeedback = useRef(0);
  const mounted = useRef(false);
  function stopAudio() {
    if (audio.current) {
      audio.current.element.pause();
      URL.revokeObjectURL(audio.current.url);
      audio.current = null;
    }
  }
  function save(p: Profile) {
    if (!persistent.current) return;
    try { localStorage.setItem(STORAGE, serialize(p)); setStorageStatus('Saved on this browser.'); }
    catch { persistent.current = false; setStorageStatus('Storage unavailable. Changes are temporary.'); }
  }
  function apply(p: Profile) { current.current = p; setProfile(p); save(p); }
  useEffect(() => {
    mounted.current = true;
    try {
      const raw = localStorage.getItem(STORAGE);
      const p = raw === null ? newProfile(crypto.getRandomValues(new Uint8Array(16))) : parseProfile(JSON.parse(raw));
      current.current = p; setProfile(p); persistent.current = true;
      if (raw === null) localStorage.setItem(STORAGE, serialize(p));
      setStorageStatus('Saved on this browser.');
    } catch {
      persistent.current = false;
      try {
        const p = newProfile(crypto.getRandomValues(new Uint8Array(16)));
        current.current = p; setProfile(p);
        setStorageStatus('Stored profile could not be loaded. Temporary mode; existing data was not overwritten.');
      } catch { setStorageStatus('Secure random generation unavailable. Discovery cannot initialize.'); }
    }
    return () => {
      mounted.current = false;
      if (timer.current) clearTimeout(timer.current);
      stopAudio();
    };
  }, []);
  function change(patch: Partial<Profile>) {
    const p = current.current;
    if (p) apply(parseProfile({...p,...patch}));
  }
  function play(p: Profile, event: Gesture, preview = false) {
    if (!p.sound && !preview) return;
    stopAudio();
    try {
      const wav = soundWav(p.seed, event);
      const buffer = new ArrayBuffer(wav.byteLength);
      new Uint8Array(buffer).set(wav);
      const url = URL.createObjectURL(new Blob([buffer], {type:'audio/wav'}));
      const element = new Audio(url);
      audio.current = {element,url};
      const release = () => { if (audio.current?.element === element) stopAudio(); };
      element.addEventListener('ended', release, {once:true});
      element.addEventListener('error', release, {once:true});
      void element.play().catch(() => { release(); if(mounted.current) setFeedback('Sound unavailable or blocked by this browser.'); });
    } catch { setFeedback('Sound unavailable on this device.'); }
  }
  function interact(event: Gesture) {
    const p = current.current;
    if (!p || !EVENTS.includes(event)) return;
    if (event === 'reframe') change({shape:SHAPES[(SHAPES.indexOf(p.shape)+1)%SHAPES.length]});
    setActivity(event); setStatus(labels[event]);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setActivity(null), 600);
    const now = Date.now();
    if (now - lastFeedback.current < 350) return;
    lastFeedback.current = now;
    play(p,event);
    const cue = hapticCue(p,event);
    if (cue && typeof navigator.vibrate === 'function') {
      try { navigator.vibrate(cue === 'medium' || cue === 'rigid' ? 20 : 10); } catch { /* visual feedback remains */ }
    }
  }
  async function readImport(file: File | undefined) {
    setPending(null);
    if (!file) return;
    try {
      if (file.size > 4096) throw Error('size');
      const p = parseProfile(JSON.parse(await file.text()));
      // A shared preset does not opt another user into sound or vibration.
      setPending({...p,sound:false,haptic:'off'}); setFeedback('Review the imported name and appearance before applying.');
    } catch { setFeedback('Invalid or oversized Weaver preset. Nothing was applied.'); }
  }
  function download() {
    const p = current.current;
    if (!p) return;
    const url = URL.createObjectURL(new Blob([serialize(p)], {type:'application/json'}));
    const a = document.createElement('a');
    a.href=url; a.download='weaver.weaver'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function share() {
    const p = current.current;
    if (!p) return;
    const text = serialize(p);
    try {
      if (navigator.share) await navigator.share({title:'Weaver personalization',text});
      else if (navigator.clipboard) { await navigator.clipboard.writeText(text); setFeedback('Personalization copied.'); }
      else download();
    } catch (e) { if (!(e instanceof DOMException && e.name === 'AbortError')) setFeedback('Sharing unavailable. Use Export instead.'); }
  }
  function reset() {
    try {
      const p = newProfile(crypto.getRandomValues(new Uint8Array(16)));
      stopAudio(); persistent.current = true; apply(p); setPending(null); setFeedback('Personalization reset.');
    } catch { setFeedback('Unable to reset. Existing profile preserved.'); }
  }
  return <section id="weaver-discovery" aria-label="Weaver discovery" className="min-w-0 scroll-mt-4 rounded-[28px] border border-[#3C5344] bg-[#101916] p-3 text-[#F2EFE5] shadow-xl sm:p-5" style={{colorScheme:'dark'}}>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 px-1 font-mono text-[10px] tracking-widest text-[#A5B7A6]"><span>WEAVER / GENESIS</span><span>LOCAL • NO INFERENCE</span></div>
    {profile ? <>
      <button type="button" aria-label="Interact with Weaver" className="w-full touch-none rounded-2xl border border-[#3C5344] bg-[#0D1511] p-3 text-center focus-visible:outline-2 focus-visible:outline-[#CD7A53]"
        onPointerDown={e=>{ if (!e.isPrimary) return; down.current={id:e.pointerId,x:e.clientX,y:e.clientY,t:Date.now()}; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerUp={e=>{const d=down.current;if(!d||d.id!==e.pointerId)return;down.current=null;interact(Math.hypot(e.clientX-d.x,e.clientY-d.y)>35?'play':Date.now()-d.t>500?'sense':'touch');}}
        onPointerCancel={()=>{down.current=null;}} onClick={e=>{if(e.detail===0)interact('touch');}}>
        <span className="block text-left font-mono text-[10px] tracking-widest text-[#A5B7A6]">{activity?'RESPONDING':'PULSE READY'}</span>
        <svg viewBox="0 0 320 150" aria-hidden="true" className={`mx-auto w-full max-w-lg transition-transform duration-300 motion-reduce:transform-none motion-reduce:transition-none ${activity?'scale-105':''}`}>
          {Array.from({length:17},(_,i)=><path key={'v'+i} d={`M${i*20} 0 V150`} stroke="#A5B7A6" opacity=".07"/>)}
          {Array.from({length:8},(_,i)=><path key={'h'+i} d={`M0 ${i*20} H320`} stroke="#A5B7A6" opacity=".07"/>)}
          {Array.from({length:7},(_,i)=><path key={i} d={waveform(profile,i)} fill="none" stroke={profile.color} opacity={i===6?1:.12+i*.045} strokeWidth={i===6?2.4:1}/>)}
        </svg>
        <span className="block break-all text-2xl font-semibold">{profile.name}</span>
        <span aria-live="polite" className="mt-1 block text-sm text-[#A5B7A6]">{status}</span>
        <span className="mt-3 block font-mono text-[10px] tracking-widest text-[#A5B7A6]">TAP · HOLD · SWIPE</span>
      </button>
      <div role="group" aria-label="Discovery controls" className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {controls.map(([event,name,icon,desc])=><button type="button" className={button+' text-left'} key={event} onClick={()=>interact(event)}><span aria-hidden="true" className="block text-xl" style={{color:profile.color}}>{icon}</span><span className="block">{name}</span><span className="block text-[11px] text-[#A5B7A6]">{desc}</span></button>)}
      </div>
      <button type="button" aria-expanded={studio} aria-controls="weaver-studio" onClick={()=>setStudio(v=>!v)} className={button+' mt-3 flex w-full items-center justify-between text-left'}><span>Weaver Studio <span className="block text-xs text-[#A5B7A6]">Free personalization</span></span><span aria-hidden="true">{studio?'−':'+'}</span></button>
      {studio&&<div id="weaver-studio" className="mt-2 space-y-3 rounded-2xl border border-[#3C5344] bg-[#17251D] p-3">
        <label className="block text-sm">Name<input className={field+' mt-1'} maxLength={32} value={profile.name} onChange={e=>{if(e.target.value.trim())change({name:e.target.value});}}/></label>
        <div role="group" aria-label="Pulse color" className="flex flex-wrap gap-2">{PALETTE.map(c=><button type="button" key={c} aria-label={'Color '+c} aria-pressed={profile.color===c} onClick={()=>change({color:c})} style={{backgroundColor:c}} className={`h-11 w-11 rounded-full border-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F2EFE5] ${profile.color===c?'border-[#F2EFE5]':'border-transparent'}`}/>)}</div>
        <label className="block text-sm">Pulse geometry<select className={field+' mt-1'} value={profile.shape} onChange={e=>change({shape:e.target.value as Profile['shape']})}>{SHAPES.map(s=><option key={s}>{s}</option>)}</select></label>
        <label className="block text-sm">Visual intensity<input className="block w-full accent-[#CD7A53]" type="range" min="10" max="85" value={profile.intensity} onChange={e=>change({intensity:Number(e.target.value)})}/></label>
        <label className="block text-sm">Vibration style<select className={field+' mt-1'} value={profile.haptic} onChange={e=>change({haptic:e.target.value as Profile['haptic']})}>{STYLES.map(s=><option key={s}>{s}</option>)}</select></label>
        <p className="text-xs text-[#A5B7A6]">Browser vibration is device-dependent. iPhone Safari uses visual and optional sound feedback.</p>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={profile.sound} onChange={e=>{change({sound:e.target.checked});if(!e.target.checked)stopAudio();}}/> Nonverbal sound</label>
        <div className="grid grid-cols-2 gap-2"><button className={button} type="button" onClick={()=>{const now=Date.now();if(now-lastFeedback.current>=350){lastFeedback.current=now;play(profile,'touch',true);}}}>Preview tone</button><button className={button} type="button" onClick={()=>{try{change({seed:seedFromBytes(crypto.getRandomValues(new Uint8Array(16)))});}catch{setFeedback('Secure random unavailable.');}}}>New signature</button><button className={button} type="button" onClick={download}>Export preset</button><button className={button} type="button" onClick={()=>void share()}>Share preset</button></div>
        <p className="text-xs text-[#A5B7A6]">Export includes your chosen name and cosmetic signature, not account data. Anyone with the preset can reproduce its appearance.</p>
        <label className="block text-sm">Import preset<input type="file" accept=".weaver,.json,application/json" className="mt-1 block w-full text-xs" onChange={e=>{void readImport(e.target.files?.[0]);e.target.value='';}}/></label>
        {pending&&<div className="rounded-lg border border-[#617968] p-3"><p className="break-all text-sm">Preview: {pending.name} · {pending.shape} · {pending.color}</p><svg viewBox="0 0 320 150" className="w-full" aria-hidden="true"><path d={waveform(pending)} fill="none" stroke={pending.color} strokeWidth="2"/></svg><div className="flex gap-2"><button className={button} type="button" onClick={()=>{stopAudio();apply(pending);setPending(null);setFeedback('Preset applied. Sound and vibration are off.');}}>Apply</button><button className={button} type="button" onClick={()=>setPending(null)}>Cancel</button></div></div>}
        <button type="button" className={button+' w-full'} onClick={()=>{if(window.confirm('Replace the cosmetic personalization stored on this browser?'))reset();}}>Reset local personalization</button>
        <p role="status" className="text-xs text-[#A5B7A6]">{storageStatus} {feedback}</p>
      </div>}
    </>:<p role="status" className="p-5 text-sm text-[#A5B7A6]">{storageStatus||'Preparing your local expression…'}</p>}
    <div className="mt-3 rounded-xl border border-[#3C5344] p-3 text-sm"><strong className="block">Take Weaver with you.</strong><p className="mt-1 text-xs text-[#A5B7A6]">Install Lattice from your browser. Existing workspace access is preserved.</p><InstallButton className={button+' mt-2 inline-flex items-center'}>Install Lattice OS ↗</InstallButton></div>
    <p className="mt-3 px-1 text-xs text-[#A5B7A6]">Procedural discovery, not neural inference. Vision and speech are not active. Preferences are browser-local, not account-synced.</p>
  </section>;
}
