/** Portable WEX personalization core. Cosmetic state is not identity or authority. */
export const PALETTE = ['#CD7A53','#83B998','#A5B7A6','#92A9E3','#C6A0D6','#E4B96B'] as const;
export const SHAPES = ['wave','signal','resonance'] as const;
export const STYLES = ['soft','crisp','rhythmic','off'] as const;
export const EVENTS = ['touch','explore','sense','play','reframe'] as const;
export type Gesture = typeof EVENTS[number];
export type Profile = {version:1; seed:string; name:string; color:typeof PALETTE[number]; shape:typeof SHAPES[number]; intensity:number; haptic:typeof STYLES[number]; sound:boolean};
export function seedFromBytes(bytes:Uint8Array):string {if(bytes.length!==16)throw Error('Expected 128 bits');return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');}
export function parseProfile(value:unknown):Profile {
 if(!value||typeof value!=='object')throw Error('Invalid profile');
 const p=value as Record<string,unknown>;
 if(p.version!==1||typeof p.seed!=='string'||!/^[0-9a-f]{32}$/.test(p.seed)||typeof p.name!=='string'||!p.name.trim()||p.name.length>32||!PALETTE.includes(p.color as Profile['color'])||!SHAPES.includes(p.shape as Profile['shape'])||!STYLES.includes(p.haptic as Profile['haptic'])||typeof p.intensity!=='number'||!Number.isFinite(p.intensity)||p.intensity<10||p.intensity>85||typeof p.sound!=='boolean')throw Error('Unsupported or invalid profile');
 return {version:1,seed:p.seed,name:p.name,color:p.color as Profile['color'],shape:p.shape as Profile['shape'],intensity:p.intensity,haptic:p.haptic as Profile['haptic'],sound:p.sound};
}
export function newProfile(bytes:Uint8Array):Profile {return {version:1,seed:seedFromBytes(bytes),name:'Weaver',color:PALETTE[0],shape:'wave',intensity:50,haptic:'soft',sound:false};}
export function serialize(p:Profile):string{return JSON.stringify(parseProfile(p));}
/** Same version-1 algorithm as the WEX-NATIVE-01 reference. Not cryptographic. */
export function signature(seed:string,channel:string):number[] {
 if(!/^[0-9a-f]{32}$/.test(seed))throw Error('Invalid seed');
 const q=Array.from({length:4},(_,i)=>parseInt(seed.slice(i*8,i*8+8),16)>>>0);
 let domain=2166136261;for(const c of channel)domain=Math.imul(domain^c.charCodeAt(0),16777619);
 for(let i=0;i<4;i++)q[i]=(q[i]^Math.imul(domain,0x9e3779b9+i*2))>>>0;
 if((q[0]|q[1]|q[2]|q[3])===0)q[0]=1;
 const rot=(x:number,n:number)=>((x<<n)|(x>>>(32-n)))>>>0;
 const next=()=>{const r=Math.imul(rot(Math.imul(q[1],5),7),9)>>>0,t=q[1]<<9;q[2]^=q[0];q[3]^=q[1];q[1]^=q[2];q[0]^=q[3];q[2]^=t;q[3]=rot(q[3],11);return r/4294967296;};
 for(let i=0;i<12;i++)next();return Array.from({length:8},next);
}
export function waveform(p:Profile,layer=6):string {
 const a=signature(p.seed,'visual');return Array.from({length:161},(_,i)=>{const x=i/160,t=x*Math.PI*2*(2.8+a[0]*3)+layer*.12,e=Math.sin(Math.PI*x)**2;let v=Math.sin(t)*.75+Math.sin(t*2+a[1]*6)*.25;if(p.shape==='signal')v=Math.sign(Math.sin(t))*Math.abs(Math.sin(t))**7;if(p.shape==='resonance')v=Math.sin(t)*Math.cos(x*Math.PI*5);return `${i?'L':'M'}${(x*320).toFixed(2)},${(75+v*e*p.intensity*.65*(layer+1)/7).toFixed(2)}`;}).join(' ');
}
export function soundWav(seed:string,event:Gesture):Uint8Array {
 const a=signature(seed,'audio:'+event),rate=24000,duration=.20+a[0]*.11,n=Math.floor(rate*duration),out=new Uint8Array(44+n*2),v=new DataView(out.buffer);const tag=(offset:number,s:string)=>{for(let i=0;i<s.length;i++)out[offset+i]=s.charCodeAt(i);};tag(0,'RIFF');v.setUint32(4,out.length-8,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,n*2,true);
 const root=230+a[1]*250;for(let i=0;i<n;i++){const t=i/rate,e=Math.min(1,t/.025)*Math.max(0,1-t/duration)**2;let s=0;for(let k=0;k<3;k++)s+=Math.sin(2*Math.PI*root*(1+k*(.45+a[2+k]*.15))*t+a[5+k]*2*Math.PI)*(.065/(k+1));v.setInt16(44+2*i,Math.round(s*e*32767),true);}return out;
}
export type HapticCue='selection'|'soft'|'light'|'medium'|'rigid';
export function hapticCue(p:Profile,event:Gesture):HapticCue|null {if(p.haptic==='off')return null;if(event==='reframe')return 'selection';if(p.haptic==='soft')return 'soft';if(p.haptic==='crisp')return 'rigid';return signature(p.seed,'haptic:'+event)[0]<.5?'light':'medium';}
