import { curve, destinationFor, destinations, origin, strand, strandCount } from '@/components/marketing/weaver/thread';

describe('Weaver public pages', () => {
  it('limits the preview to the five English destinations and their children', () => {
    for (const page of destinations) expect(destinationFor('/en/' + page)).toBe(page);
    expect(destinationFor('/en/blog/series/architecture')).toBe('blog');
    expect(destinationFor('/en/downloads/linux')).toBe('downloads');
    for (const path of ['/en', '/en/blogger', '/en/dashboard', '/en/docs', '/fr/blog', '/es/support']) {
      expect(destinationFor(path)).toBeUndefined();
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
    expect(shapes.size).toBe(5);
  });
});
