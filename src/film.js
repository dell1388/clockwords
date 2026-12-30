// film.js — the vintage war-film pass.
//
// Everything on the battlefield is drawn to an offscreen frame; this takes
// that frame and runs it through a projector: olive-graded stock, exposure
// flicker, grain, dust and the odd scratch, with a vignette and
// burned-in corners. The HUD is drawn after it and stays clean, because a
// chamber you cannot read is not atmosphere, it is a bug.
//
// The frame is laid down pixel for pixel and never moves. It used to weave and
// jump in the gate by fractions of a pixel, which smeared every edge in it and
// read as stutter.

const TILES = 6;                 // grain frames, cycled so the noise never repeats visibly
const HALO = 4;                  // the halation is blurred on a frame this many times smaller
let grain = null, dust = null, halo = null, hctx = null;

function buildGrain(w, h) {
  grain = [];
  for (let k = 0; k < TILES; k++) {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 256;
    const x = c.getContext('2d');
    const img = x.createImageData(256, 256);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const v = 128 + (Math.random() - 0.5) * 255;
      d[i] = d[i + 1] = d[i + 2] = v;
      d[i + 3] = 26 + Math.random() * 42;
    }
    x.putImageData(img, 0, 0);
    grain.push(c);
  }
  // a few hairs and specks that live on the gate for a frame or two
  dust = [];
  for (let i = 0; i < 90; i++) {
    dust.push({ x: Math.random() * w, y: Math.random() * h,
      r: 0.6 + Math.random() * 1.8, hair: Math.random() < 0.18,
      len: 6 + Math.random() * 26, a: Math.random() * Math.PI });
  }
}

// One scene-sized scratch, running down the frame for a little while.
let scratch = null;
function stepScratch(w, dt) {
  if (scratch) {
    scratch.t -= dt;
    scratch.x += scratch.drift * dt;
    if (scratch.t <= 0) scratch = null;
  } else if (Math.random() < dt * 0.9) {
    scratch = { x: Math.random() * w, t: 0.08 + Math.random() * 0.5,
      drift: (Math.random() - 0.5) * 40, w: 0.6 + Math.random() * 1.4,
      a: 0.05 + Math.random() * 0.14 };
  }
}

// Exposure: old stock breathes. A muzzle flash lifts it hard, then it settles.
export function exposure(t, flash = 0) {
  const base = 1 + Math.sin(t * 23.7) * 0.015 + Math.sin(t * 3.1) * 0.02;
  return base + flash * 0.5;
}

// Draw the finished scene through the projector onto the visible context.
export function project(ctx, scene, t, dt, { flash = 0, w, h, k = 1, grade = true } = {}) {
  if (!grain) buildGrain(w, h);
  stepScratch(w, dt);
  const ex = exposure(t, flash);

  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();

  // the stock itself: desaturated, warm, contrasty, a touch over-exposed
  ctx.filter = grade
    ? `grayscale(0.48) sepia(0.26) contrast(${(1.26 * ex).toFixed(3)}) brightness(${(0.98 * ex).toFixed(3)}) saturate(1.15)`
    : 'none';
  ctx.drawImage(scene, 0, 0, scene.width / k, scene.height / k);
  ctx.filter = 'none';

  // halation: the bright parts bleed into the emulsion. A blur has no detail to
  // lose, so it is made on a small frame, which costs a fraction as much.
  if (!halo) {
    halo = document.createElement('canvas');
    halo.width = Math.ceil(w / HALO); halo.height = Math.ceil(h / HALO);
    hctx = halo.getContext('2d');
    hctx.imageSmoothingQuality = 'medium';
  }
  hctx.clearRect(0, 0, halo.width, halo.height);
  hctx.filter = `blur(${9 / HALO}px) brightness(1.3)`;
  hctx.drawImage(scene, 0, 0, halo.width, halo.height);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = 0.11 + flash * 0.34;
  ctx.drawImage(halo, 0, 0, w, h);
  ctx.restore();

  // grain, one speck to a whole number of pixels so it stays sharp and fine
  const tile = grain[(Math.floor(t * 24) % TILES + TILES) % TILES];
  const speck = Math.max(1, Math.round(k / 1.5)), size = 256 * speck;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = 0.34;
  const ox = Math.floor(Math.random() * size), oy = Math.floor(Math.random() * size);
  for (let x = -ox; x < w * k; x += size) {
    for (let y = -oy; y < h * k; y += size) ctx.drawImage(tile, x, y, size, size);
  }
  ctx.restore();

  // dust and hairs on the gate — a fraction of them each frame
  ctx.save();
  const seed = Math.floor(t * 24);
  for (let i = 0; i < dust.length; i++) {
    if ((i + seed) % 17) continue;
    const d = dust[i];
    ctx.globalAlpha = 0.10 + Math.random() * 0.2;
    ctx.fillStyle = Math.random() < 0.6 ? '#120f09' : '#efe7cf';
    if (d.hair) {
      ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(d.x, d.y);
      ctx.quadraticCurveTo(d.x + Math.cos(d.a) * d.len * 0.6, d.y + Math.sin(d.a) * d.len * 0.4,
        d.x + Math.cos(d.a) * d.len, d.y + Math.sin(d.a) * d.len);
      ctx.stroke();
    } else {
      ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.restore();

  if (scratch) {
    ctx.save();
    ctx.globalAlpha = scratch.a;
    ctx.fillStyle = '#f6efd8';
    ctx.fillRect(scratch.x, 0, scratch.w, h);
    ctx.globalAlpha = scratch.a * 0.5;
    ctx.fillStyle = '#17120a';
    ctx.fillRect(scratch.x + scratch.w, 0, 0.7, h);
    ctx.restore();
  }

  // vignette and burned corners
  const v = ctx.createRadialGradient(w / 2, h * 0.5, h * 0.3, w / 2, h * 0.5, w * 0.72);
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, 'rgba(8,6,3,0.6)');
  ctx.fillStyle = v; ctx.fillRect(0, 0, w, h);

  ctx.restore();
}

// ── the leader: a countdown academy leader before a wave ───────────────────
export function drawLeader(ctx, k, n, w, h) {
  // k runs 1 -> 0 across one second of the count; n is the number showing
  ctx.save();
  ctx.fillStyle = '#0d0b07'; ctx.fillRect(0, 0, w, h);
  const cx = w / 2, cy = h / 2, r = Math.min(w, h) * 0.42;

  ctx.strokeStyle = 'rgba(228,220,196,0.5)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.arc(cx, cy, r * 0.62, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx - r, cy); ctx.lineTo(cx + r, cy); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx, cy - r); ctx.lineTo(cx, cy + r); ctx.stroke();

  // the sweep hand
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-Math.PI / 2 + (1 - k) * Math.PI * 2);
  ctx.fillStyle = 'rgba(228,220,196,0.22)';
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, r, 0, Math.PI / 2); ctx.closePath(); ctx.fill();
  ctx.restore();

  ctx.fillStyle = '#e8e0c4';
  ctx.font = `${Math.round(r * 1.1)}px 'Saira Stencil One', Impact, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(n), cx, cy + r * 0.04);
  ctx.restore();
}
