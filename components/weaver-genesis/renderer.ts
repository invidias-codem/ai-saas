import type { Preferences } from './model';
// Shared procedural mark. Time and feedback are controlled by this instance only.
export function mountPulse(canvas: HTMLCanvasElement, settings: Preferences) {
  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) return null;
  const c = ctx;
  const media = matchMedia('(prefers-reduced-motion: reduce)');
  let config = settings, frame = 0, t = 0, last = 0, kick = 0, seed = 22;
  const rnd = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
  const pi = Math.PI, full = pi * 2, sin = Math.sin, cos = Math.cos;
  const dust = Array.from({ length: 1750 }, () => [rnd() * full, (rnd() - .5) * (.1 + .9 * rnd() ** 3), rnd() ** 3, rnd()]);
  const reduced = () => media.matches || config.reduced;
  function draw() {
    const hue = config.hue, power = (.58 + config.intensity / 150), R = 161 * (1 + .025 * sin(t * 1.6) + kick * .07), side = canvas.width;
    c.setTransform(side / 600, 0, 0, side / 600, side / 2, side / 2);
    c.clearRect(-300, -300, 600, 600);
    const color = (l: number, a: number, h = 0) => 'hsla(' + (hue + h) + ',100%,' + l + '%,' + Math.min(1, a * power) + ')';
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 298);
    for (const [p, value] of [[0, '#1410209c'], [.35, '#110c20a6'], [.45, color(38, .38)], [.533, color(58, .72)], [.58, color(57, .31)], [.7, color(57, .1)], [1, color(52, 0)]] as const)
      g.addColorStop(p, value);
    c.fillStyle = g;
    c.fillRect(-300, -300, 600, 600);
    c.globalCompositeOperation = 'lighter';
    // Two families of phase-shifted strands form the edge of the ring.
    const point = (a: number, k: number, b = 0) => R * (1 + .025 * sin(3 * a + t * .8) + .01 * cos(5 * a - t) + (.068 + kick * .035) * sin(3 * a - 1.1 * t + k * 4 + b) + .046 * cos(4 * a + .73 * t - k * 3 + b) + .03 * sin(2 * a - t * .6 + k * 2) + k * .055);
    const trace = (k: number, b: number) => {
      c.beginPath();
      for (let i = 0; i <= 250; i++) {
        const a = full * i / 250, r = point(a, k, b);
        c.lineTo(r * cos(a), r * sin(a));
      }
      c.closePath();
    };
    for (let j = 0; j < 2; j++) {
      const b = j * 2.4;
      for (let i = 0; i < 35; i++) {
        const k = i / 17 - 1;
        trace(k, b);
        const bright = i === 16 || i === 6 || i === 27;
        c.lineWidth = bright ? 1.22 : .62;
        c.strokeStyle = color(j ? 65 : 70, bright ? .52 : .23, j ? 13 : -9);
        c.stroke();
        if (bright) {
          c.lineWidth = 5;
          c.strokeStyle = color(58, .09);
          c.stroke();
          c.lineWidth = 16;
          c.strokeStyle = color(52, .032);
          c.stroke();
        }
      }
    }
    for (const [theta, dist, m, z] of dust) {
      const a = theta + t * (z - .5) * .11, r = point(a, z * 2 - 1) + R * dist * (1 + kick);
      const w = .47 + 1.85 * m, x = r * cos(a), y = r * sin(a);
      c.fillStyle = color(80, (.12 + m * .68) * (.78 + .22 * sin(7 * theta + t * 1.5)), z * 40 - 22);
      c.fillRect(x, y, w, w);
      if (m > .965) {
        c.fillStyle = color(75, .11);
        c.fillRect(x - 2, y - 2, 6, 6);
      }
    }
    for (let i = 0; i < 5; i++) {
      const a = i * 1.2566 + t * .17, r = point(a, .3);
      const x = r * cos(a), y = r * sin(a);
      const light = c.createRadialGradient(x, y, 0, x, y, 26);
      light.addColorStop(0, color(95, .88));
      light.addColorStop(.17, color(72, .48));
      light.addColorStop(1, color(54, 0));
      c.fillStyle = light;
      c.fillRect(x - 26, y - 26, 52, 52);
    }
    c.globalCompositeOperation = 'source-over';
  }
  function loop(now: number) {
    if (!last || now - last >= 32) {
      const dt = Math.min(60, now - last) / 1000;
      last = now;
      t += dt * (.22 + config.speed * .009 + kick * 1.1);
      kick = Math.max(0, kick - dt * 1.55);
      draw();
    }
    frame = requestAnimationFrame(loop);
  }
  function refresh() {
    cancelAnimationFrame(frame);
    last = 0;
    canvas.width = canvas.height = Math.min(1050, Math.max(430, Math.round(canvas.clientWidth * devicePixelRatio)));
    if (reduced())
      kick = 0;
    draw();
    if (!reduced() && !document.hidden)
      frame = requestAnimationFrame(loop);
  }
  media.addEventListener('change', refresh);
  window.addEventListener('resize', refresh);
  document.addEventListener('visibilitychange', refresh);
  refresh();
  return {
    set(next: Preferences) {
      config = next;
      refresh();
    },
    react(strength: number) {
      if (!reduced()) kick = strength;
    },
    destroy() {
      cancelAnimationFrame(frame);
      media.removeEventListener('change', refresh);
      window.removeEventListener('resize', refresh);
      document.removeEventListener('visibilitychange', refresh);
    },
  };
}
