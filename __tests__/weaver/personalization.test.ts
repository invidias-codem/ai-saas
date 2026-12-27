import { EVENTS, SHAPES, hapticCue, newProfile, parseProfile, seedFromBytes, serialize, signature, soundWav, waveform } from '@/lib/weaver/personalization';

const profile = newProfile(Uint8Array.from({ length: 16 }, (_, i) => i));

describe('Weaver v1 cosmetic personalization', () => {
  test('matches the native golden vector', () => {
    expect(profile.seed).toBe('000102030405060708090a0b0c0d0e0f');
    expect(signature(profile.seed, 'visual')).toEqual([0.3061831353697926,0.2981393716763705,0.18177493009716272,0.06214473210275173,0.25716688274405897,0.5210931347683072,0.6081369142048061,0.7610882050357759]);
    expect(() => seedFromBytes(new Uint8Array(15))).toThrow();
    expect(signature(profile.seed,'visual')).not.toEqual(signature(profile.seed,'audio:touch'));
  });
  test('rejects malformed profiles and strips authority fields', () => {
    for (const patch of [{version:2},{seed:'bad'},{name:' '},{intensity:NaN},{intensity:100},{sound:'true'},{color:'red'},{haptic:'bogus'}]) {
      expect(() => parseProfile({...profile,...patch})).toThrow();
    }
    expect(parseProfile({...profile, premium:true, token:'not-exportable'})).toEqual(profile);
    expect(JSON.parse(serialize(profile))).toEqual(profile);
  });
  test('bounds deterministic visual geometry', () => {
    for (const shape of SHAPES) {
      const p = {...profile,shape};
      const path = waveform(p);
      expect(path).toBe(waveform(p));
      expect(path.split(' ')).toHaveLength(161);
      for (const point of path.split(' ')) {
        const y=Number(point.split(',')[1]);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(150);
      }
    }
  });
  test('bounds deterministic PCM sound', () => {
    for (const event of EVENTS) {
      const wav = soundWav(profile.seed,event);
      expect(wav).toEqual(soundWav(profile.seed,event));
      const view=new DataView(wav.buffer);
      expect(String.fromCharCode(...wav.subarray(0,4))).toBe('RIFF');
      expect(view.getUint32(4,true)).toBe(wav.length-8);
      expect(view.getUint32(24,true)).toBe(24000);
      expect(view.getUint32(40,true)).toBe(wav.length-44);
      expect((wav.length-44)/48000).toBeLessThanOrEqual(.32);
      expect(Array.from({length:(wav.length-44)/2},(_,i)=>Math.abs(view.getInt16(44+i*2,true))).every(x=>x<5000)).toBe(true);
    }
    expect(soundWav(profile.seed,'touch')).not.toEqual(soundWav(profile.seed,'play'));
  });
  test('vibration opt-out is unconditional', () => {
    for (const event of EVENTS) expect(hapticCue({...profile,haptic:'off'},event)).toBeNull();
  });
});
