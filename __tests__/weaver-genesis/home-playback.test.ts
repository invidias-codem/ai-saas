import { nextFrame, scenes, start } from '@/app/[locale]/(home)/demo-playback';

describe('Weaver homepage chat playback', () => {
  it('plays a complete conversation per topic, then wraps back to Explore', () => {
    let frame = start(0);
    const topics: string[] = [];
    for (const scene of scenes) {
      topics.push(scenes[frame.index].topic);
      for (let n = 0; n < scene.prompt.length; n++) {
        expect(frame.phase).toBe('typing');
        expect(frame.length).toBe(n);
        frame = nextFrame(frame).next;
      }
      expect(frame.length).toBe(scene.prompt.length);
      frame = nextFrame(frame).next;
      expect(frame.phase).toBe('send');
      frame = nextFrame(frame).next;
      expect(frame.phase).toBe('working');
      expect(frame.length).toBe(0);
      frame = nextFrame(frame).next;
      let received = 0;
      while (frame.phase === 'responding') {
        expect(frame.length).toBeGreaterThan(received);
        expect(frame.length).toBeLessThanOrEqual(scene.reply.length);
        received = frame.length;
        frame = nextFrame(frame).next;
      }
      expect(received).toBe(scene.reply.length);
      expect(frame.phase).toBe('result');
      expect(nextFrame(frame).delay).toBeGreaterThanOrEqual(5000);
      frame = nextFrame(frame).next;
    }
    expect(topics).toEqual(['Explore', 'Write', 'Poster', 'Build']);
    expect(frame).toEqual(start(0));
  });

  it('starts each selection and replay with an empty composer', () => {
    scenes.forEach((_, index) => {
      expect(start(index)).toEqual({ index, phase: 'typing', length: 0 });
      expect(start(index)).not.toBe(start(index));
    });
  });
});
