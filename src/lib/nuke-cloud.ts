/**
 * Animated mushroom cloud that stands on the map at the reported hit place, like a mountain pushed
 * out of the earth. It is drawn on a 2D canvas with a small perspective camera: a crater with a
 * rocky rim lies on the ground, and the fire, stem and cap are built from many soft shaded 3D puffs
 * that are depth-sorted and slowly circle, so the cloud reads as a solid object with real depth.
 */
type RGB = [number, number, number];
type Part = 'rock' | 'base' | 'stem' | 'cap';
type Puff = {
  part: Part; x: number; y: number; z: number; r: number;
  heat: number; seed: number; swirl: number; orbit: number;
};
type Drawn = { sx: number; sy: number; rp: number; depth: number; c: RGB; hi: RGB; lo: RGB; alpha: number };

const W = 480, H = 600, CX = W / 2, CY0 = 326, F = 980;
const CAM_Y = 0.45, CAM_Z = 4.25, PITCH = 0.1171;
const COS_P = Math.cos(PITCH), SIN_P = Math.sin(PITCH);
const CAP_Y = 1.42, FIRE_Y = 1.3;
const TAU = Math.PI * 2;

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const ease = (v: number) => 1 - Math.pow(1 - clamp(v), 3);
const smooth = (a: number, b: number, v: number) => {
  const x = clamp((v - a) / (b - a));
  return x * x * (3 - 2 * x);
};
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Colour of a puff: 0 is cold charcoal smoke, 1 is white-hot fire. */
function heatColor(h: number): RGB {
  h = clamp(h);
  if (h > 0.8) return mix([255, 196, 96], [255, 248, 214], (h - 0.8) / 0.2);
  if (h > 0.55) return mix([162, 88, 46], [255, 196, 96], (h - 0.55) / 0.25);
  if (h > 0.28) return mix([66, 50, 43], [162, 88, 46], (h - 0.28) / 0.27);
  return mix([36, 29, 28], [66, 50, 43], h / 0.28);
}

function makePuffs(): Puff[] {
  let seed = 20261229;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const out: Puff[] = [];
  // Rocks and clods of earth thrown up around the crater lip.
  for (let i = 0; i < 14; i++) {
    const a = rnd() * TAU, rad = 0.52 + rnd() * 0.22;
    out.push({ part: 'rock', x: Math.cos(a) * rad, y: 0.02 + rnd() * 0.04, z: Math.sin(a) * rad, r: 0.03 + rnd() * 0.035, heat: 0, seed: rnd() * TAU, swirl: 0, orbit: 0 });
  }
  // Dust and fire rolling out along the ground (the base that makes it look rooted in the earth).
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * TAU + rnd() * 0.4, rad = 0.16 + Math.sqrt(rnd()) * 0.44;
    out.push({ part: 'base', x: Math.cos(a) * rad, y: 0.03 + rnd() * 0.16, z: Math.sin(a) * rad, r: 0.1 + rnd() * 0.09, heat: clamp(0.84 - rad * 1.15 + rnd() * 0.2), seed: rnd() * TAU, swirl: 0, orbit: 0 });
  }
  // Stem: puffs twisting up the centre line from the ground to the cap.
  for (let i = 0; i < 44; i++) {
    const u = rnd();
    const y = 0.08 + u * 1.16;
    const orbit = 0.08 + 0.09 * Math.sin(u * Math.PI) + rnd() * 0.06;
    out.push({
      part: 'stem', x: 0, y, z: 0, r: 0.095 + 0.055 * Math.sin(u * Math.PI) + rnd() * 0.05,
      heat: clamp(0.26 + 0.46 * Math.max(0, 1 - u * 2.2) + 0.36 * Math.max(0, (u - 0.7) / 0.3) + rnd() * 0.1),
      seed: rnd() * TAU, swirl: rnd() * TAU, orbit,
    });
  }
  // Cap: a wide, flattish mushroom head. Hot underside near the fireball, cold dark smoke outside.
  const cap = (count: number, rMin: number, rMax: number, yMin: number, yMax: number, rMinP: number, rMaxP: number, bias: number) => {
    for (let i = 0; i < count; i++) {
      const a = rnd() * TAU, rad = rMin + Math.sqrt(rnd()) * (rMax - rMin);
      const y = yMin + rnd() * (yMax - yMin);
      const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      const dist = Math.hypot(x, y - (FIRE_Y - CAP_Y), z);
      out.push({ part: 'cap', x, y: CAP_Y + y, z, r: rMinP + rnd() * (rMaxP - rMinP), heat: clamp(0.95 - dist * 1.08 + rnd() * 0.12 - bias), seed: rnd() * TAU, swirl: 0, orbit: 0 });
    }
  };
  cap(26, 0.2, 0.48, -0.22, -0.04, 0.12, 0.17, 0);      // hot underside
  cap(30, 0.48, 0.66, -0.18, 0.0, 0.12, 0.17, 0.12);    // lower skirt, cooler
  cap(48, 0.4, 0.78, -0.06, 0.14, 0.12, 0.18, 0);       // outer ring
  cap(36, 0.0, 0.54, 0.1, 0.32, 0.12, 0.18, 0.08);      // rounded crown
  return out;
}

export function drawNuclearCloud(canvas: HTMLCanvasElement): () => void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};
  canvas.width = W;
  canvas.height = H;
  const puffs = makePuffs();
  const start = performance.now();
  let raf = 0;
  let last = 0;

  const draw = (now: number) => {
    raf = requestAnimationFrame(draw);
    if (now - last < 40) return; // about 24 frames a second: smooth but light on phone batteries
    last = now;
    const t = (now - start) / 1000;
    const rise = ease(t / 3.2); // column shoots up from the ground
    const bloom = ease(clamp((t - 0.35) / 3.4)); // cap spreads out after the stem is on its way
    const az = Math.sin(t * 0.33) * 0.09; // slow turn of the camera around the cloud
    const ca = Math.cos(az), sa = Math.sin(az);

    const proj = (x: number, y: number, z: number) => {
      const wx = x * ca - z * sa;
      const wz = x * sa + z * ca;
      const dy = y - CAM_Y;
      const dz = wz - CAM_Z;
      const depth = dy * SIN_P - dz * COS_P;
      const up = dy * COS_P + dz * SIN_P;
      const inv = F / depth;
      return { sx: CX + wx * inv, sy: CY0 - up * inv, inv, depth };
    };
    const groundPath = (r: number, ox = 0, oz = 0, sz = 1) => {
      ctx.beginPath();
      for (let i = 0; i <= 44; i++) {
        const a = (i / 44) * TAU;
        const p = proj(ox + Math.cos(a) * r, 0, oz + Math.sin(a) * r * sz);
        if (i === 0) ctx.moveTo(p.sx, p.sy); else ctx.lineTo(p.sx, p.sy);
      }
      ctx.closePath();
    };

    ctx.clearRect(0, 0, W, H);

    // Shadow thrown on the ground beside the crater.
    ctx.fillStyle = 'rgba(0,0,0,.28)';
    groundPath(1.1, 0.5, 0.2, 0.5); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,.24)';
    groundPath(0.84, 0.38, 0.15, 0.55); ctx.fill();

    // Scorched, raised earth around the hit point; this is what makes the cloud come out of the ground.
    ctx.fillStyle = 'rgba(24,16,11,.9)';
    groundPath(0.72); ctx.fill();
    ctx.strokeStyle = 'rgba(88,62,42,.95)';
    ctx.lineWidth = 3;
    groundPath(0.72); ctx.stroke();

    // Glowing crater floor and hot core.
    const o = proj(0, 0, 0);
    const rx = (F * 0.5) / o.depth;
    const crater = ctx.createRadialGradient(o.sx, o.sy, 2, o.sx, o.sy, rx);
    crater.addColorStop(0, 'rgba(255,238,176,.96)');
    crater.addColorStop(0.32, 'rgba(255,142,46,.9)');
    crater.addColorStop(0.72, 'rgba(150,42,12,.62)');
    crater.addColorStop(1, 'rgba(40,16,8,0)');
    ctx.fillStyle = crater;
    groundPath(0.5); ctx.fill();
    ctx.fillStyle = `rgba(255,220,140,${(0.8 * smooth(0.1, 0.8, t)).toFixed(3)})`;
    groundPath(0.19); ctx.fill();

    // Shockwave rings racing across the ground.
    const ringAmt = smooth(0, 0.3, rise);
    for (let k = 0; k < 3; k++) {
      const p = (t * 0.32 + k / 3) % 1;
      ctx.strokeStyle = `rgba(255,186,96,${(0.48 * (1 - p) * ringAmt).toFixed(3)})`;
      ctx.lineWidth = 2.6 * (1 - p) + 0.6;
      groundPath(0.28 + p * 0.98); ctx.stroke();
    }

    // Build every puff in 3D, project it, then paint from the back to the front.
    const list: Drawn[] = [];
    const appearBase = clamp(t / 0.7);
    for (const p of puffs) {
      let x = p.x, y = p.y, z = p.z, r = p.r, heat = p.heat;
      if (p.part === 'base') {
        r *= (0.4 + 0.6 * appearBase) * (1 + 0.06 * Math.sin(t * 1.4 + p.seed));
      } else if (p.part === 'stem') {
        y = p.y * (0.06 + 0.94 * rise);
        const a = p.swirl + t * 0.22 + y * 2.4;
        const orb = p.orbit * (0.35 + 0.65 * rise);
        x = Math.cos(a) * orb + 0.025 * Math.sin(t * 0.9 + p.y * 6 + p.seed);
        z = Math.sin(a) * orb;
        r *= (0.35 + 0.65 * clamp(rise * 1.5)) * (1 + 0.05 * Math.sin(t * 1.7 + p.seed));
      } else if (p.part === 'cap') {
        const sc = 0.22 + 0.78 * bloom;
        y = CAP_Y * rise + (p.y - CAP_Y) * sc;
        x = p.x * sc;
        z = p.z * sc;
        r *= sc * (1 + 0.045 * Math.sin(t * 1.5 + p.seed));
        heat = clamp(heat + 0.05 * Math.sin(t * 3 + p.seed));
      }
      const q = proj(x, y, z);
      const rp = r * q.inv;
      if (rp < 0.5) continue;
      const c = p.part === 'rock' ? ([64, 46, 36] as RGB) : heatColor(heat);
      const hi = p.part === 'rock'
        ? mix(c, [140, 104, 76], 0.3)
        : mix(c, [255, 214, 158], 0.06 + 0.52 * Math.pow(heat, 1.35));
      const lo = mix(c, [10, 7, 7], 0.4);
      list.push({ sx: q.sx, sy: q.sy, rp, depth: q.depth, c, hi, lo, alpha: p.part === 'rock' ? 0.95 : 0.92 });
    }
    list.sort((a, b) => b.depth - a.depth);
    for (const d of list) {
      // Very soft edges: puffs melt into each other like smoke instead of looking like glossy balls.
      const g = ctx.createRadialGradient(d.sx - d.rp * 0.3, d.sy - d.rp * 0.34, Math.max(0.5, d.rp * 0.05), d.sx, d.sy, d.rp);
      g.addColorStop(0, `rgba(${Math.round(d.hi[0])},${Math.round(d.hi[1])},${Math.round(d.hi[2])},${d.alpha})`);
      g.addColorStop(0.38, `rgba(${Math.round(d.c[0])},${Math.round(d.c[1])},${Math.round(d.c[2])},${(d.alpha - 0.03).toFixed(2)})`);
      g.addColorStop(0.72, `rgba(${Math.round(d.lo[0])},${Math.round(d.lo[1])},${Math.round(d.lo[2])},${(d.alpha * 0.55).toFixed(2)})`);
      g.addColorStop(1, `rgba(${Math.round(d.lo[0])},${Math.round(d.lo[1])},${Math.round(d.lo[2])},0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(d.sx, d.sy, d.rp, 0, TAU);
      ctx.fill();
    }

    // White-hot fireball core and its warm glow over the surrounding puffs.
    const fb = proj(0, FIRE_Y * rise, 0);
    const fireAmt = smooth(0.08, 0.5, t);
    const flicker = 0.86 + 0.14 * Math.sin(t * 8.1) * Math.sin(t * 3.3);
    const fr = ((F * 0.36 * (0.28 + 0.72 * bloom)) / fb.depth) * flicker;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const glow = ctx.createRadialGradient(fb.sx, fb.sy, 2, fb.sx, fb.sy, fr * 2.4);
    glow.addColorStop(0, `rgba(255,176,80,${0.3 * fireAmt})`);
    glow.addColorStop(0.5, `rgba(255,116,36,${0.15 * fireAmt})`);
    glow.addColorStop(1, 'rgba(255,80,0,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(fb.sx, fb.sy, fr * 2.4, 0, TAU); ctx.fill();
    const core = ctx.createRadialGradient(fb.sx - fr * 0.08, fb.sy - fr * 0.1, fr * 0.03, fb.sx, fb.sy, fr * 1.1);
    core.addColorStop(0, `rgba(255,255,238,${0.96 * fireAmt})`);
    core.addColorStop(0.28, `rgba(255,226,124,${0.86 * fireAmt})`);
    core.addColorStop(0.62, `rgba(255,140,42,${0.46 * fireAmt})`);
    core.addColorStop(1, 'rgba(214,60,10,0)');
    ctx.fillStyle = core;
    ctx.beginPath(); ctx.arc(fb.sx, fb.sy, fr * 1.1, 0, TAU); ctx.fill();
    ctx.restore();

    // Embers and sparks lifting off the ground and drifting out of the cap.
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const sparkAmt = smooth(0.15, 0.7, t);
    for (let i = 0; i < 46; i++) {
      const a = i * 2.399 + i * 0.7;
      const sp = 0.4 + (((i * 37) % 10) / 10) * 0.5;
      const u = (t * (0.09 + ((i * 13) % 7) / 70) + ((i * 137) % 100) / 100) % 1;
      const rad = 0.12 + Math.sin(u * Math.PI) * sp * (0.35 + 0.65 * rise);
      const y = u * (1.7 + 0.5 * bloom) * (0.25 + 0.75 * rise);
      const q = proj(Math.cos(a) * rad, y, Math.sin(a) * rad);
      const sz = (1.2 + ((i * 7) % 5) * 0.42) * (0.6 + 0.4 * rise) * (1 - u * 0.45);
      ctx.fillStyle = `rgba(255,${180 + ((i * 11) % 50)},90,${((1 - u) * 0.9 * sparkAmt).toFixed(3)})`;
      ctx.beginPath(); ctx.arc(q.sx, q.sy, Math.max(0.5, sz), 0, TAU); ctx.fill();
    }
    ctx.restore();

    // First instant: a bright flash as the fire breaks out of the ground.
    if (t < 0.75) {
      const fl = 1 - t / 0.75;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const flash = ctx.createRadialGradient(o.sx, o.sy, 2, o.sx, o.sy, 205);
      flash.addColorStop(0, `rgba(255,250,230,${(0.95 * fl).toFixed(3)})`);
      flash.addColorStop(0.4, `rgba(255,170,70,${(0.6 * fl).toFixed(3)})`);
      flash.addColorStop(1, 'rgba(255,90,0,0)');
      ctx.fillStyle = flash;
      ctx.beginPath(); ctx.arc(o.sx, o.sy, 205, 0, TAU); ctx.fill();
      ctx.restore();
    }
  };

  raf = requestAnimationFrame(draw);
  return () => cancelAnimationFrame(raf);
}
