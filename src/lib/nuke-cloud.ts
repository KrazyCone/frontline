/**
 * Animated 3D-style mushroom cloud drawn on a canvas. It sits on the map at the place where a nuclear
 * strike was reported hit, and grows, billows and glows while the alert is active.
 */
export function drawNuclearCloud(canvas: HTMLCanvasElement): () => void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};
  const W = 420, H = 420, cx = W / 2, groundY = H - 46;
  canvas.width = W;
  canvas.height = H;

  // Fixed pseudo-random numbers so every run draws the same cloud shape.
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const capLobes = Array.from({ length: 28 }, () => {
    const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd());
    return { x: Math.cos(a) * d, y: Math.sin(a) * d * 0.62 - 0.18, r: 0.34 + rnd() * 0.3, phase: rnd() * Math.PI * 2, bob: 0.02 + rnd() * 0.03 };
  }).sort((a, b) => a.y - b.y);
  const stemPuffs = Array.from({ length: 16 }, () => ({ side: rnd() * 2 - 1, off: rnd(), r: 0.35 + rnd() * 0.5, speed: 0.06 + rnd() * 0.07 }));
  const embers = Array.from({ length: 34 }, () => ({ off: rnd(), side: rnd() * 2 - 1, speed: 0.25 + rnd() * 0.5, size: 1 + rnd() * 2.2 }));

  const start = performance.now();
  const ease = (v: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, v)), 3);
  let raf = 0;
  let last = 0;

  const draw = (now: number) => {
    raf = requestAnimationFrame(draw);
    if (now - last < 40) return; // about 25 frames a second: smooth but light on phone batteries
    last = now;
    const t = (now - start) / 1000;
    const g = ease(t / 4); // the cloud rises and spreads over about 4 seconds
    ctx.clearRect(0, 0, W, H);
    const capR = 96 * g;
    const stemH = 196 * g;
    const capY = groundY - stemH - capR * 0.42;

    // Dark soft backdrop so the cloud stays visible on the light map too.
    const back = ctx.createRadialGradient(cx, groundY - stemH * 0.7, 8, cx, groundY - stemH * 0.7, 200);
    back.addColorStop(0, 'rgba(8,5,4,.78)');
    back.addColorStop(0.62, 'rgba(8,5,4,.35)');
    back.addColorStop(1, 'rgba(8,5,4,0)');
    ctx.fillStyle = back;
    ctx.beginPath(); ctx.arc(cx, groundY - stemH * 0.7, 205, 0, Math.PI * 2); ctx.fill();

    // Shockwave rings spreading over the ground.
    for (let k = 0; k < 3; k++) {
      const p = (t * 0.42 + k / 3) % 1;
      const rx = 24 + p * 158 * g;
      ctx.strokeStyle = `rgba(255,176,88,${(0.55 * (1 - p) * g).toFixed(3)})`;
      ctx.lineWidth = 3.2 * (1 - p) + 0.5;
      ctx.beginPath(); ctx.ellipse(cx, groundY, rx, rx * 0.3, 0, 0, Math.PI * 2); ctx.stroke();
    }

    // Ground fire glow.
    const groundGlow = ctx.createRadialGradient(cx, groundY, 2, cx, groundY, 104 * g + 8);
    groundGlow.addColorStop(0, `rgba(255,240,200,${0.95 * g})`);
    groundGlow.addColorStop(0.35, `rgba(255,150,50,${0.68 * g})`);
    groundGlow.addColorStop(1, 'rgba(255,70,0,0)');
    ctx.fillStyle = groundGlow;
    ctx.beginPath(); ctx.ellipse(cx, groundY, 108 * g + 8, 40 * g + 6, 0, 0, Math.PI * 2); ctx.fill();

    // Stem of smoke and fire.
    const stemGrad = ctx.createLinearGradient(0, groundY, 0, capY);
    stemGrad.addColorStop(0, '#ffc15a');
    stemGrad.addColorStop(0.22, '#d97a32');
    stemGrad.addColorStop(0.6, '#7c5847');
    stemGrad.addColorStop(1, '#4a3d39');
    ctx.fillStyle = stemGrad;
    ctx.beginPath();
    ctx.moveTo(cx - 24 - 8 * g, groundY);
    ctx.quadraticCurveTo(cx - 34 * g, groundY - stemH * 0.5, cx - 42 * g, capY);
    ctx.lineTo(cx + 42 * g, capY);
    ctx.quadraticCurveTo(cx + 34 * g, groundY - stemH * 0.5, cx + 24 + 8 * g, groundY);
    ctx.closePath(); ctx.fill();
    // Lit edge of the stem.
    const rim = ctx.createLinearGradient(cx - 44 * g, 0, cx + 10, 0);
    rim.addColorStop(0, 'rgba(255,214,140,0)');
    rim.addColorStop(0.5, 'rgba(255,214,140,.4)');
    rim.addColorStop(1, 'rgba(255,214,140,0)');
    ctx.fillStyle = rim;
    ctx.beginPath();
    ctx.moveTo(cx - 20 - 5 * g, groundY);
    ctx.quadraticCurveTo(cx - 30 * g, groundY - stemH * 0.5, cx - 38 * g, capY);
    ctx.lineTo(cx - 22 * g, capY);
    ctx.quadraticCurveTo(cx - 16 * g, groundY - stemH * 0.5, cx - 8, groundY);
    ctx.closePath(); ctx.fill();

    // Smoke puffs climbing the stem.
    for (const p of stemPuffs) {
      const u = (p.off + t * p.speed) % 1;
      const y = groundY - u * stemH;
      const half = (26 + (42 - 26) * u + 4) * g;
      const x = cx + p.side * half * 0.78 + Math.sin(t * 0.8 + p.off * 9) * 5 * g;
      const r = (7 + p.r * 10) * g;
      const hot = Math.max(0, 1 - u * 1.8);
      const gr = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
      gr.addColorStop(0, `rgba(${Math.round(150 + hot * 100)},${Math.round(110 + hot * 80)},${Math.round(90 + hot * 30)},.8)`);
      gr.addColorStop(1, 'rgba(50,36,30,0)');
      ctx.fillStyle = gr;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }

    // Dark smoky skirt under the fireball.
    ctx.fillStyle = 'rgba(46,34,30,.85)';
    ctx.beginPath(); ctx.ellipse(cx, capY + capR * 0.34, capR * 0.92, capR * 0.34, 0, 0, Math.PI * 2); ctx.fill();

    // Billowing cap lobes, painted back to front with a light on the upper left.
    for (const p of capLobes) {
      const wobble = Math.sin(t * 0.7 + p.phase) * p.bob;
      const x = cx + (p.x + wobble) * capR;
      const y = capY + (p.y - wobble * 0.6) * capR;
      const r = p.r * capR * (0.9 + 0.06 * Math.sin(t * 1.1 + p.phase));
      const gr = ctx.createRadialGradient(x - r * 0.38, y - r * 0.42, r * 0.08, x, y, r);
      const hot = Math.max(0, 0.75 - Math.hypot(p.x, p.y + 0.1) * 0.9);
      gr.addColorStop(0, `rgba(${Math.round(150 + hot * 105)},${Math.round(84 + hot * 105)},${Math.round(52 + hot * 70)},.95)`);
      gr.addColorStop(0.55, `rgba(${Math.round(104 + hot * 80)},${Math.round(62 + hot * 45)},${Math.round(46 + hot * 22)},.9)`);
      gr.addColorStop(1, 'rgba(38,28,26,.88)');
      ctx.fillStyle = gr;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }

    // White-hot fireball core with rolling flames.
    const flicker = 0.9 + 0.1 * Math.sin(t * 7.3) * Math.sin(t * 3.1);
    const fireR = capR * 0.72 * flicker;
    const fire = ctx.createRadialGradient(cx - capR * 0.08, capY - capR * 0.2, fireR * 0.05, cx, capY, fireR);
    fire.addColorStop(0, 'rgba(255,255,238,.98)');
    fire.addColorStop(0.24, 'rgba(255,226,120,.96)');
    fire.addColorStop(0.5, 'rgba(255,140,40,.86)');
    fire.addColorStop(0.78, 'rgba(210,58,18,.55)');
    fire.addColorStop(1, 'rgba(150,30,0,0)');
    ctx.fillStyle = fire;
    ctx.beginPath(); ctx.arc(cx, capY, fireR, 0, Math.PI * 2); ctx.fill();
    if (capR < 1) return; // nothing else to draw during the first frames

    // Rising sparks.
    for (const p of embers) {
      const u = (p.off + t * p.speed * 0.25) % 1;
      const spread = 16 + u * (capR * 0.95 + 18);
      const x = cx + p.side * spread + Math.sin(t * 2 + p.off * 20) * 6;
      const y = groundY - 20 - u * (stemH + capR * 1.1);
      ctx.fillStyle = `rgba(255,${Math.round(170 + 60 * Math.sin(t * 5 + p.off * 9))},90,${(0.85 * (1 - u * 0.5)).toFixed(3)})`;
      ctx.beginPath(); ctx.arc(x, y, p.size * g, 0, Math.PI * 2); ctx.fill();
    }
  };

  raf = requestAnimationFrame(draw);
  return () => cancelAnimationFrame(raf);
}
