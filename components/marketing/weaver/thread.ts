export const destinations = ['sovereign', 'downloads', 'blog', 'privacy', 'support', 'telegram', 'linkedin', 'slack', 'docs', 'models', 'explore'] as const;
export type Destination = typeof destinations[number];

export function destinationFor(path: string): Destination | undefined {
  const [, locale, section] = path.split('/');
  return locale === 'en' ? destinations.find(name => name === section) : undefined;
}

// Four cubic arcs per strand let each shape unfold from the same four-loop mark.
function oval(rx: number, ry: number, angle: number, offset = 0) {
  const a = rx * .552285, b = ry * .552285;
  const c = Math.cos(angle), s = Math.sin(angle);
  return [[0, -ry], [a, -ry], [rx, -b], [rx, 0], [rx, b], [a, ry], [0, ry],
    [-a, ry], [-rx, b], [-rx, 0], [-rx, -b], [-a, -ry], [0, -ry]]
    .flatMap(([x, y]) => [(x + offset) * c - y * s, (x + offset) * s + y * c]);
}

export const strandCount = 32;

export function strand(page: Destination, i: number) {
  const u = i / (strandCount - 1);
  const k = u * 2 - 1;
  switch (page) {
    case 'sovereign': {
      const tier = Math.floor(i / 4) / 7;
      return oval(46 + tier * 42, 153 - tier * 27, Math.PI / 4 + (i % 4) * Math.PI / 2, 62 - tier * 32);
    }
    case 'downloads': {
      const y = 66 * k;
      const x = 160 - 48 * u;
      return [0,y+82, -46,y+82, -x,y-11, -x,y-62,
        -x,y-117, -70,y+8, 0,y+8, 70,y+8, x,y-117, x,y-62,
        x,y-11, 46,y+82, 0,y+82];
    }
    case 'blog': {
      const spread = Math.floor(i / 2) / 15;
      const x = 70 + spread * 118, y = -126 + 143 * spread;
      return [0,35, 15,y+18, x-50,y-10, x,y,
        x+8,y+12, x+8,y+88, x,y+98, x*.61,y+87, 44,80, 0,106,
        -1,97, -1,45, 0,35].map((v, j) => j % 2 ? v : v * (i % 2 ? -1 : 1));
    }
    case 'privacy':
      return oval(53, 115, i * Math.PI * 2 / strandCount, 79);
    case 'telegram': {
      // Two separate folds. Keep the channel around the spark open.
      const t = Math.floor(i / 2) / (strandCount / 2 - 1);
      const x = 188 - 59 * t, y = 142 - 106 * t;
      const tip = 28 + 51 * t;
      return [tip,0, tip+23,-28, x-30,-y, x,-y,
        x+40,-y, x-45,-22, x-45,0, x-45,22, x+40,y, x,y,
        x-30,y, tip+23,28, tip,0].map((v, j) => j % 2 ? v : v * (i % 2 ? -1 : 1));
    }
    case 'linkedin': {
      // A pen stroke that rolls over itself before leaving the page.
      const x = 200 - 64 * u, y = 145 - 99 * u;
      return [-x,64, -x+48,102, -96,-y, -30,-y,
        38,-y, -94,120, -42,120, 6,120, 65,-98+70*u, 109,-98+70*u,
        153,-98+70*u, 60,97, -x,64];
    }
    case 'slack': {
      const t = Math.floor(i / 2) / (strandCount / 2 - 1);
      const x = 185 - 39 * t, y = 146 - 100 * t;
      return [0,0, 42,-32, 38,-y, x-25,-y,
        x+38,-y, x+26,-24, x-12,21, x-37,55, 73,32+86*t, 49,25+65*t,
        25,17+43*t, 15,14, 0,0].map(v => v * (i % 2 ? -1 : 1));
    }
    case 'docs': {
      // Four directions on a folded paper compass.
      const t = Math.floor(i / 4) / 7;
      const a = (i % 4) * Math.PI / 2;
      const x = 166 - 64 * t, y = 83 - 60 * t;
      const c = Math.cos(a), s = Math.sin(a);
      return [[0,0],[22,-12],[x/2,-y],[x,-y/2],[x+3,-y/3],[x+6,-4],[x,0],
        [x-30,18],[45,y],[16,20],[9,13],[4,4],[0,0]]
        .flatMap(([p,q]) => [p*c-q*s, p*s+q*c]);
    }
    case 'models': {
      // Each layer folds around the same center at a different angle.
      const angle = u * Math.PI * .82;
      return oval(150 - 64 * u, 44 + 48 * u, angle - 1.18);
    }
    case 'explore': {
      // A tilted globe of meridians and two bands of orbital rings.
      if (i < 21) {
        const width = i < 10 ? (i + 1) * 10.8 : 2 + (i - 10) * 10.1;
        return oval(width, 108, -.43 + (i < 10 ? Math.PI / 2 : 0));
      }
      const radius = 154 + (i - 21) * 5 + (i > 26 ? 15 : 0);
      return oval(radius, radius * .21, -.43);
    }
    case 'support': {
      const x = 140 + 45 * u, y = 138 - 63 * u;
      const b = 65 + 56 * k;
      return [0,0, b,-y, x,-y, x,0, x,y, b,y, 0,0,
        -b,-y, -x,-y, -x,0, -x,y, -b,y, 0,0];
    }
  }
}

export function origin(i: number) {
  return oval(71, 116, (i % 4) * Math.PI / 4);
}

export function curve(points: number[]) {
  const rounded = points.map(n => Math.round(n * 100) / 100);
  return 'M' + rounded.slice(0, 2).join(' ') + ' C' + rounded.slice(2).join(' ') + 'Z';
}
