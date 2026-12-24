import { curve, destinationFor, destinations, origin, strand, strandCount } from '@/components/marketing/weaver/thread';

describe('Weaver public pages', () => {
  it('limits the preview to the selected English destinations and their children', () => {
    for (const page of destinations) expect(destinationFor('/en/' + page)).toBe(page);
    expect(destinationFor('/en/explore')).toBe('explore');
    expect(destinationFor('/en/explore/memory')).toBe('explore');
    expect(destinationFor('/en/explorers')).toBeUndefined();
    expect(destinationFor('/en/linkedin')).toBe('linkedin');
    expect(destinationFor('/en/slack')).toBe('slack');
    expect(destinationFor('/en/models')).toBe('models');
    expect(destinationFor('/en/docs')).toBe('docs');
    expect(destinationFor('/en/telegram')).toBe('telegram');
    expect(destinationFor('/en/blog/series/architecture')).toBe('blog');
    expect(destinationFor('/en/downloads/linux')).toBe('downloads');
    for (const path of ['/en', '/en/blogger', '/en/dashboard', '/fr/docs', '/fr/blog', '/es/support', '/en/telegram-bot', '/fr/telegram']) {
      expect(destinationFor(path)).toBeUndefined();
    }
  });

  it('leaves a gap at the center of the offline Telegram mark', () => {
    for (let i = 0; i < strandCount; i++) {
      const side = i % 2 ? -1 : 1;
      const xs = strand('telegram', i).filter((_, j) => j % 2 === 0);
      expect(xs.every(x => x * side > 12)).toBe(true);
    }
  });

  it('keeps the strands closed and compatible with the four arcs of the mark', () => {
    const shapes = new Set<string>();
    for (const page of destinations) {
      for (let i = 0; i < strandCount; i++) {
        const points = strand(page, i);
        expect(points.length).toBe(26);
        expect(points.length).toBe(origin(i).length);
        expect(points.every(Number.isFinite)).toBe(true);
        expect(points.slice(0, 2)).toEqual(points.slice(-2));
      }
      shapes.add(curve(strand(page, 0)));
    }
    expect(shapes.size).toBe(destinations.length);
  });
});
