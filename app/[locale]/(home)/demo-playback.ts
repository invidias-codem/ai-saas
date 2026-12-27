export const scenes = [
  {
    topic: 'Explore',
    prompt: 'Why do stars twinkle more than planets?',
    reply: 'Moving air bends starlight on its way to you. A star looks like a single point, so you see each flicker. A planet looks like a tiny disk, and all those flickers tend to cancel out.',
  },
  {
    topic: 'Write',
    prompt: 'Invite my neighbors to a stargazing night.',
    reply: 'Lights out, eyes up!\n\nMeet us in the courtyard this Friday at 9 PM. Bring a blanket and a warm drink. We’ll bring the star maps and help you spot Saturn. No telescope needed.',
  },
  {
    topic: 'Poster',
    prompt: 'Make a retro poster for Friday’s star party.',
    reply: 'Here’s a poster for the courtyard.',
  },
  {
    topic: 'Build',
    prompt: 'Build a sky journal for our sightings.',
    reply: 'Here’s your first night in the journal.',
  },
] as const;

export type Frame = {
  index: number;
  phase: 'typing' | 'send' | 'working' | 'responding' | 'result';
  length: number;
};

export function start(index: number): Frame {
  return { index, phase: 'typing', length: 0 };
}

// One timeout per visible frame. The finished result stays still while people read.
export function nextFrame(frame: Frame): { delay: number; next: Frame } {
  const { index, length } = frame;
  const { prompt, reply } = scenes[index];
  const nextWord = () => length + (reply.slice(length).match(/^\s*\S+/)?.[0].length ?? 0);
  switch (frame.phase) {
    case 'typing':
      if (length === prompt.length) return { delay: 470, next: { ...frame, phase: 'send' } };
      return {
        delay: length === 0 ? 360 : prompt[length - 1] === ' ' ? 94 : 38 + (length * 7) % 24,
        next: { ...frame, length: length + 1 },
      };
    case 'send':
      return { delay: 160, next: { index, phase: 'working', length: 0 } };
    case 'working':
      return { delay: 850, next: { index, phase: 'responding', length: nextWord() } };
    case 'responding': {
      if (length === reply.length) return { delay: 320, next: { ...frame, phase: 'result' } };
      return {
        delay: /[.!?]$/.test(reply.slice(0, length)) ? 255 : 95,
        next: { ...frame, length: nextWord() },
      };
    }
    case 'result':
      return { delay: 6500, next: start((index + 1) % scenes.length) };
  }
}
