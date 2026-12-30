// main.js — bootstrap, the loop, input and the screen state machine.

import { Game, W, H, PLAY_H } from './game.js';
import { Boiler, startingInventory } from './boiler.js';
import { rollLoot } from './content.js';
import * as progress from './progress.js';
import { loadDictionary, dictSize, loadProblems } from './dict.js';
import { draw, makeBackground, setScale, chamberAt } from './render.js';
import * as ui from './ui.js';
import { sfx, unlock, setMuted, isMuted } from './audio.js';
import { onBadge } from './achievements.js';
import { TRICKS } from './wordcraft.js';

const canvas = document.getElementById('stage');
const ctx = canvas.getContext('2d');

const kb = document.getElementById('kb');
const touch = matchMedia('(hover: none)').matches || 'ontouchstart' in window;
if (touch) document.body.classList.add('touch');

let game = null, state = 'loading', last = 0, clock = 0, introGo = null, howBack = null, provingBack = null;

onBadge(b => { ui.toast(b); sfx.win(); });

// The board is painted at exactly the size it is shown, one canvas pixel to one
// screen pixel, and its corner sits on a whole pixel. Painting it at any other
// size and letting the browser stretch it is what makes it fuzzy.
let quality = 1, stale = true;
function fit() {
  const dpr = window.devicePixelRatio || 1;
  const wrap = document.getElementById('wrap');
  const vw = window.innerWidth, vh = window.innerHeight;
  // Fill a small window, but never blow the board up on a full-size desktop
  // page: past 1:1 it only grows as far as MAX_SCALE, with a gutter around it.
  const GUTTER = 24, MAX_SCALE = 1.2;
  const sc = Math.max(0.1, Math.min((vw - GUTTER) / W, (vh - GUTTER) / H, MAX_SCALE));
  const pw = Math.round(W * sc * dpr), ph = Math.round(H * sc * dpr);
  const snap = v => Math.round(v * dpr) / dpr;
  wrap.style.width = pw / dpr + 'px';
  wrap.style.height = ph / dpr + 'px';
  wrap.style.left = snap((vw - pw / dpr) / 2) + 'px';
  // held upright, a phone's keyboard comes up over the lower half: sit above it
  wrap.style.top = snap((vh - ph / dpr) * (touch && vh > vw ? 0.2 : 0.5)) + 'px';
  wrap.style.setProperty('--k', sc);

  // MAX_PAINT keeps a very dense screen from asking for more than it can show.
  // `quality` is only ever below 1 on a machine that could not keep up.
  const MAX_PAINT = 3;
  const k = Math.min(MAX_PAINT, pw / W) * quality;
  const cw = Math.round(W * k), ch = Math.round(H * k);
  if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  ctx.setTransform(cw / W, 0, 0, cw / W, 0, 0);
  ctx.imageSmoothingEnabled = true;
  setScale(cw / W);
  stale = true;
}
window.addEventListener('resize', fit);
// Dragging the window to a screen of another density is not always a resize.
(function watchDensity() {
  matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
    .addEventListener('change', () => { fit(); watchDensity(); }, { once: true });
})();

// A smooth picture beats a fine one, so a machine that cannot paint the board
// quickly enough gets it a step coarser. If a step buys nothing the painting was
// not what held it back (a phone saving power stops at 30 frames whatever it
// draws), so the step is handed back and the matter is closed.
const pace = { n: 0, sum: 0, before: 0, done: false };
function keepPace(ms) {
  if (pace.done || ms > 250) return;              // a gap that long is a hidden tab
  if (++pace.n <= 20) return;                     // let a change settle first
  pace.sum += ms;
  if (pace.n < 110) return;
  const avg = pace.sum / 90;
  pace.n = pace.sum = 0;
  if (pace.before && avg > pace.before * 0.9) { quality /= 0.8; pace.done = true; fit(); return; }
  pace.before = 0;
  if (avg < 22) return;
  // never coarser than an ordinary screen: below that it is only fuzzy again
  if (quality * 0.8 < Math.max(0.5, 0.99 / (window.devicePixelRatio || 1))) { pace.done = true; return; }
  pace.before = avg; quality *= 0.8; fit();
}

// ── the run, and what survives a bad wave ─────────────────────────────────
const snapshot = g => ({
  boiler: g.boiler.serialize(), secrets: g.secrets, score: g.score,
  stats: g.stats, pending: g.pending, upgrades: g.upgrades,
});

function gameFrom(snap, levelNo) {
  const g = snap
    ? new Game({
        boiler: Boiler.deserialize(snap.boiler), secrets: snap.secrets, score: snap.score,
        stats: snap.stats, pending: snap.pending || [], upgrades: snap.upgrades,
      })
    : new Game({ boiler: new Boiler(startingInventory()) });
  g.levelNo = levelNo;
  return g;
}

// Only reachable from a save that records progress but no magazine (an old or
// hand-edited one): build something plausible rather than a beginner's rack.
function outfitFor(level) {
  const b = new Boiler(startingInventory());
  for (let i = 0; i < Math.min(28, (level - 1) * 2); i++) {
    const loot = rollLoot(Math.max(1, level - 1), 2);
    b.stow(loot.letter, 'iron', loot.level);
  }
  return snapshot(new Game({ boiler: b, secrets: 4 + level * 2, levelNo: level }));
}

// ── flow ───────────────────────────────────────────────────────────────────
function toTitle() {
  state = 'title';
  ui.show('title');
  ui.renderTitle(progress.load(), {
    newGame,
    cont: () => enterLevel(progress.furthest()),
    boiler: () => toWorkshop(progress.furthest(), toTitle),
    test: () => toProving(toTitle),
    how: () => { state = 'howto'; ui.show('howto'); howBack = ui.renderHow(toTitle); },
    tricks: () => toTricks(toTitle),
    sound: syncMute,
  });
}

// The field manual, reachable from the title and from pause.
function toTricks(back) {
  const was = state;
  state = 'tricks';
  ui.show('tricks');
  ui.renderTricks(() => { if (was === 'pause') { state = 'pause'; ui.show('pause'); } else back(); });
  howBack = () => { if (was === 'pause') { state = 'pause'; ui.show('pause'); } else back(); };
}

function newGame() {
  progress.reset();
  game = gameFrom(null, 1);
  toIntro(1);
}

// Whichever wave you pick, you walk in with the run's boiler. It is not tied
// to the level, so replaying an early one does not hand back an early loadout.
function enterLevel(n) {
  game = gameFrom(progress.loadout() || (n === 1 ? null : outfitFor(n)), n);
  toIntro(n);
}

function toIntro(n) {
  state = 'intro';
  ui.show('intro');
  introGo = ui.renderIntro(n, {
    onGo: () => beginLevel(n),
    onBoiler: () => toWorkshop(n, () => toIntro(n)),
    onBack: () => toTitle(),
  });
}

// A room of standing targets: type anything, read the damage off.
function toProving(back = toTitle) {
  game = gameFrom(progress.loadout(), Math.max(1, progress.furthest()));
  game.startSandbox();
  provingBack = back;
  state = 'play';
  ui.show('none');
  kb.value = '';
  if (touch) focusKb(); else canvas.focus();
}

// The armoury as a screen in its own right, reachable from the title, the
// level select, or the card in front of a night.
function toWorkshop(n, back = toTitle) {
  game = gameFrom(progress.loadout() || (n === 1 ? null : outfitFor(n)), n);
  state = 'boiler';
  ui.show('boiler');
  const stash = () => progress.setLoadout(snapshot(game));
  ui.renderBoiler(game, {
    standalone: true,
    onNext: () => { stash(); beginLevel(n); },
    onChange: stash,
    onBack: () => { stash(); back(); },
    onTest: () => { stash(); toProving(() => toWorkshop(n, back)); },
  });
}

function beginLevel(n) {
  game.levelNo = n;
  game.startLevel(n);
  state = 'play';
  ui.show('none');
  kb.value = '';
  if (touch) focusKb(); else canvas.focus();
}

function toBoiler() {
  progress.cleared(game.levelNo, game.score);
  const next = game.levelNo + 1;
  state = 'boiler';
  ui.show('boiler');
  const stash = () => progress.setLoadout(snapshot(game));
  stash();
  ui.renderBoiler(game, {
    onNext: () => {
      game.levelNo = next;
      stash();
      toIntro(next);
    },
    onChange: stash,
    onMenu: () => { stash(); toTitle(); },
    onTest: () => { stash(); toProving(toBoiler); },
  });
}

function toOver() {
  // Whatever fell this wave is yours, won or lost.
  if (game.pending.length) {
    for (const loot of game.pending) game.boiler.deposit(loot.letter, 'iron', loot.level);
    game.boiler.applyQuotas();
    game.pending = [];
    progress.setLoadout(snapshot(game));
  }
  state = 'over';
  ui.show('gameover');
  ui.renderOver(game, { retry: () => enterLevel(game.levelNo), title: toTitle });
}

function togglePause() {
  if (state === 'play') {
    state = 'pause';
    ui.show('pause');
    ui.renderPause(game, {
      resume: () => { state = 'play'; ui.show('none'); if (touch) focusKb(); else canvas.focus(); },
      tricks: () => toTricks(toTitle),
      restart: () => enterLevel(game.levelNo),
      title: toTitle,
    });
  } else if (state === 'pause') {
    state = 'play'; ui.show('none');
    if (touch) focusKb(); else canvas.focus();
  }
}

// ── input ──────────────────────────────────────────────────────────────────
// On a phone there is no physical keyboard, so a transparent field over the rack
// raises the soft one and mirrors straight into the word.
kb.addEventListener('input', () => {
  if (!game) return;
  const v = kb.value.toLowerCase().replace(/[^a-z]/g, '').slice(0, 28);
  if (v.length > game.typed.length) sfx.key();
  game.typed = v;
  kb.value = v;
});
kb.addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); if (state === 'play') { game.submit(); kb.value = ''; } }
});
function focusKb() { if (touch && state === 'play') { try { kb.focus(); } catch (_) {} } }
canvas.addEventListener('touchstart', focusKb, { passive: true });

window.addEventListener('keydown', e => {
  unlock();
  if (e.target === kb) return;
  if (state === 'intro') {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); introGo && introGo(); return; }
    if (e.key === 'Escape') {
      e.preventDefault();
      const back = document.querySelector('#intro #b-back');
      if (back) back.click();
      return;
    }
  }
  if (state === 'boiler' && e.key === 'Escape') { e.preventDefault();
    const back = document.querySelector('#boiler #b-back'); if (back) back.click(); return; }
  if (state === 'tricks' && (e.key === 'Escape' || e.key === 'Enter' || e.key === 'Backspace')) {
    e.preventDefault(); howBack ? howBack() : toTitle(); return;
  }
  if (state === 'howto' && (e.key === 'Escape' || e.key === 'Enter' || e.key === 'Backspace')) {
    e.preventDefault(); howBack ? howBack() : toTitle(); return;
  }
  if (state !== 'play') {
    if (e.key === 'Escape' && state === 'pause') togglePause();
    return;
  }
  if (e.key === 'Escape') {
    e.preventDefault();
    if (game.sandbox) { const back = provingBack || toTitle; provingBack = null; back(); }
    else togglePause();
    return;
  }
  // any key cuts the leader short
  if (game.skipLeader() && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); return; }
  if (e.key === 'Delete') { game.clear(); kb.value = ''; e.preventDefault(); return; }
  if (e.key === 'Enter') { game.submit(); kb.value = ''; e.preventDefault(); return; }
  if (e.key === 'Backspace') { game.backspace(); e.preventDefault(); return; }
  if (e.key === ' ') { game.submit(); kb.value = ''; e.preventDefault(); return; }
  if (e.key.length === 1 && /[a-zA-Z]/.test(e.key)) { game.type(e.key); e.preventDefault(); }
});

function pointer(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * (W / r.width), y: (e.clientY - r.top) * (H / r.height) };
}
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('pointerdown', e => {
  unlock();
  if (state !== 'play') return;
  const p = pointer(e);
  if (e.button === 2 || e.shiftKey) { if (p.y < PLAY_H) game.aim = p; return; }
  if (p.y >= PLAY_H) {
    // a letter you cannot use goes back in the bag, and counts towards the reload
    const i = chamberAt(p.x, p.y);
    if (i >= 0) game.dumpChamber(i);
  }
});
canvas.addEventListener('pointermove', e => {
  if (state === 'play' && game.aim) { const p = pointer(e); game.aim = { x: p.x, y: Math.min(p.y, PLAY_H) }; }
});
window.addEventListener('pointerup', () => { if (game) game.aim = null; });

const muteBtn = document.getElementById('mute');
function syncMute() {
  muteBtn.textContent = isMuted() ? '🔇' : '🔊';
  muteBtn.title = isMuted() ? 'Sound off — click for sound' : 'Sound on — click to mute';
  muteBtn.setAttribute('aria-label', muteBtn.title);
}
muteBtn.onclick = () => { unlock(); setMuted(!isMuted()); syncMute(); };

// exposed for debugging and for the automated smoke tests
window.CLOCKWORDS = {
  get game() { return game; }, get state() { return state; }, sfx,
  // a door for the benchmark in tools/: start any wave with a plausible rack
  dev: {
    get quality() { return quality; },
    startWave(n, rof = 0) {
      progress.setLoadout(outfitFor(n));
      enterLevel(n);
      game.upgrades.rof = rof;
      game.skipLeader();
      return { wave: n, rof: game.upgrades.rof, letters: game.boiler.inventory.length };
    },
  },
};

// ── loop ───────────────────────────────────────────────────────────────────
function frame(ts) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (ts - last) / 1000 || 0);
  if (state === 'play') keepPace(ts - last);
  last = ts;
  clock += dt;
  if (!game) return;
  if (state === 'play') {
    // A heavy kill drops the world into slow motion for a beat.
    game.update(dt * (game.slowmo > 0 ? 0.35 + 0.65 * (1 - game.slowmo) : 1));
    // The first time a trick ever lands, say what it just did.
    while (game.newTricks.length) {
      const id = game.newTricks.shift();
      if (!progress.markTrick(id)) continue;
      const tk = TRICKS[id];
      ui.toast({ name: `${tk.name} \u2014 a new trick`, desc: tk.note });
      sfx.ding();
    }
    if (game.outroDone()) {
      if (game.over) toOver();
      else if (game.won) toBoiler();
    }
  } else {
    game.decay(dt * 0.4);
  }
  // The armoury covers the board, so the board holds still behind it and the
  // whole frame is left for the panel.
  if (state === 'boiler' && !stale) return;
  stale = state !== 'boiler';
  draw(ctx, game, clock);
}

// ── go ─────────────────────────────────────────────────────────────────────
// A game that will not start must at least say why. Anything thrown before the
// title screen is up lands on the loading plate instead of leaving it spinning.
function bootFailed(what, err) {
  const msg = (err && (err.message || err.reason || err)) || 'unknown';
  console.error('boot failed:', what, err);
  ui.setLoading(1, `${what}: ${msg}`.slice(0, 140));
  const txt = document.getElementById('loadtxt');
  if (txt) txt.style.color = '#e8845c';
}
window.addEventListener('error', e => {
  if (state === 'loading') bootFailed('failed to start', e.error || e.message);
});
window.addEventListener('unhandledrejection', e => {
  if (state === 'loading') bootFailed('failed to start', e.reason);
});

(async function boot() {
  try {
    fit();
    syncMute();
    ui.show('loading');
    ui.setLoading(0, 'Opening the field manual…');
    // Wait for the stencil faces, but never let a slow font host hold up the game.
    // The canvas asks for them by name: it cannot make the browser fetch a face
    // that no panel has used yet.
    const faces = ['20px "Saira Stencil One"', '14px Oswald', '600 14px Oswald', '14px "IBM Plex Mono"', '600 14px "IBM Plex Mono"'];
    try { await Promise.race([Promise.all(faces.map(f => document.fonts.load(f))), new Promise(r => setTimeout(r, 2500))]); } catch (_) {}
    const n = await loadDictionary(p => ui.setLoading(p, `Opening the field manual… ${Math.round(p * 100)}%`));
    if (loadProblems.length) console.warn('lexicon:', loadProblems.join(' · '));
    ui.setLoading(1, n > 1000 ? `${n.toLocaleString()} words ready`
      : `only ${n} words — the lexicon did not load (${loadProblems[0] || 'no reason given'})`);
    makeBackground();
    game = gameFrom(null, 1);
    game.startLevel(1);
    requestAnimationFrame(frame);
    setTimeout(toTitle, 250);
  } catch (e) {
    bootFailed('failed to start', e);
  }
})();
