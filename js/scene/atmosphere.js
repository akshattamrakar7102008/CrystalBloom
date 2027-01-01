import { clamp, createRng, wrap01 } from '../core/random.js?v=9';
import { rgba } from './palette.js?v=10';
import { glowSprite } from './sprites.js?v=12';
import {
  bakeCanvasFilterInto,
  getBakeFilters,
  isSceneBakeEnabled,
} from './sprite-bake.js?v=3';

const TAU = Math.PI * 2;

/* ------------------------------------------------------------------ */
/*  Baked mist sheets and ambient wash                                */
/* ------------------------------------------------------------------ */

function paintMistSheet(seed, tint, blobs) {
  const W = 288;
  const H = 96;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const rng = createRng(seed);

  for (let i = 0; i < blobs; i += 1) {
    const x = 0.16 + (i / Math.max(1, blobs - 1)) * 0.68 + (rng() - 0.5) * 0.08;
    const y = 0.5 + (rng() - 0.5) * 0.26;
    const rx = 0.09 + rng() * 0.11;
    const ry = 0.2 + rng() * 0.24;
    const strength = 0.2 + rng() * 0.16;

    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    gradient.addColorStop(0, rgba(tint, strength));
    gradient.addColorStop(0.45, rgba(tint, strength * 0.46));
    gradient.addColorStop(1, rgba(tint, 0));

    ctx.save();
    ctx.translate(x * W, y * H);
    ctx.scale(rx * W, ry * H);
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  /* Feather both axes so the sheet melts into the scene on every side. */
  ctx.globalCompositeOperation = 'destination-in';
  const sideMask = ctx.createLinearGradient(0, 0, W, 0);
  sideMask.addColorStop(0, 'rgba(0, 0, 0, 0)');
  sideMask.addColorStop(0.2, 'rgba(0, 0, 0, 1)');
  sideMask.addColorStop(0.8, 'rgba(0, 0, 0, 1)');
  sideMask.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = sideMask;
  ctx.fillRect(0, 0, W, H);

  const topMask = ctx.createLinearGradient(0, 0, 0, H);
  topMask.addColorStop(0, 'rgba(0, 0, 0, 0)');
  topMask.addColorStop(0.32, 'rgba(0, 0, 0, 1)');
  topMask.addColorStop(0.7, 'rgba(0, 0, 0, 1)');
  topMask.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = topMask;
  ctx.fillRect(0, 0, W, H);

  return canvas;
}

function paintAmbientWash() {
  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const pools = [
    { x: 0.26, y: 0.3, rx: 0.36, ry: 0.24, color: [104, 226, 244], alpha: 0.16 },
    { x: 0.75, y: 0.3, rx: 0.32, ry: 0.26, color: [152, 122, 250], alpha: 0.16 },
    { x: 0.5, y: 0.58, rx: 0.56, ry: 0.14, color: [126, 194, 255], alpha: 0.12 },
    { x: 0.5, y: 0.64, rx: 0.24, ry: 0.11, color: [255, 186, 224], alpha: 0.07 },
  ];

  for (const pool of pools) {
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    gradient.addColorStop(0, rgba(pool.color, pool.alpha));
    gradient.addColorStop(0.5, rgba(pool.color, pool.alpha * 0.42));
    gradient.addColorStop(1, rgba(pool.color, 0));
    ctx.save();
    ctx.translate(pool.x * size, pool.y * size);
    ctx.scale(pool.rx * size, pool.ry * size);
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  return canvas;
}

const MIST_SHEETS = Object.freeze([
  {
    seed: 0x51a7,
    tint: [146, 198, 255],
    blobs: 7,
    top: 0.54,
    height: 0.27,
    alpha: 0.24,
    speed: 0.032,
    phase: 0.6,
    range: 0.055,
    parallax: 6,
    breatheSpeed: 0.11,
  },
  {
    seed: 0x7e57,
    tint: [170, 166, 255],
    blobs: 6,
    top: 0.68,
    height: 0.23,
    alpha: 0.2,
    speed: 0.041,
    phase: 2.8,
    range: 0.06,
    parallax: 10,
    breatheSpeed: 0.09,
  },
]);

const LOW_MIST = Object.freeze({
  seed: 0x0f06,
  tint: [128, 204, 240],
  blobs: 6,
  top: 0.82,
  height: 0.2,
  alpha: 0.24,
  speed: 0.048,
  phase: 4.4,
  range: 0.05,
  parallax: 15,
  breatheSpeed: 0.08,
});

const MOTE_TINTS = [
  ['white', 0.22],
  ['cyan', 0.24],
  ['turquoise', 0.18],
  ['lavender', 0.2],
  ['ice', 0.16],
];

const ORB_TINTS = ['cyan', 'lavender', 'rose', 'turquoise', 'ice', 'blue'];

function pickTint(rng, entries) {
  let roll = rng();
  for (const [tint, weight] of entries) {
    roll -= weight;
    if (roll <= 0) return tint;
  }
  return entries[entries.length - 1][0];
}

function buildMotes(width, height, density = 1) {
  const rng = createRng(0x307e5);
  const count = clamp(Math.round((width / 28) * density), 18, 58);
  const unit = clamp(Math.min(width, height) / 900, 0.62, 1.12);
  const motes = [];

  for (let i = 0; i < count; i += 1) {
    const tint = pickTint(rng, MOTE_TINTS);
    motes.push({
      x: 0.02 + rng() * 0.96,
      y: rng(),
      rise: 0.006 + rng() * 0.014,
      sway: 0.008 + rng() * 0.022,
      swaySpeed: 0.18 + rng() * 0.42,
      phase: rng() * TAU,
      hover: 0.1 + rng() * 0.28,
      size: (4.5 + Math.pow(rng(), 2) * 10.5) * unit,
      alpha: 0.38 + rng() * 0.5,
      speed: 0.7 + rng() * 1.9,
      depth: 0.4 + rng() * 0.6,
      sprite: glowSprite(tint),
      /* M12-A: identity for draw-time baked-variant resolution. */
      tint,
    });
  }

  return motes;
}

function buildOrbs(width, height, density = 1) {
  const rng = createRng(0xb0cea1);
  const count = clamp(Math.round((width / 170) * density), 4, 11);
  const unit = clamp(Math.min(width, height) / 900, 0.62, 1.15);
  const orbs = [];

  for (let i = 0; i < count; i += 1) {
    const tint = ORB_TINTS[Math.floor(rng() * ORB_TINTS.length)];
    orbs.push({
      x: 0.04 + rng() * 0.92,
      y: rng(),
      rise: 0.004 + rng() * 0.009,
      sway: 0.012 + rng() * 0.024,
      swaySpeed: 0.07 + rng() * 0.14,
      phase: rng() * TAU,
      size: (110 + rng() * 180) * unit,
      alpha: 0.035 + rng() * 0.045,
      pulseSpeed: 0.2 + rng() * 0.35,
      depth: 0.5 + rng() * 0.5,
      sprite: glowSprite(tint),
      /* M12-A: identity for draw-time baked-variant resolution. */
      tint,
    });
  }

  return orbs;
}

/**
 * Milestone 4 — atmosphere: ambient light, drifting mist, rising motes and
 * soft foreground bokeh. Motes and orbs live in normalised coordinates and
 * wrap deterministically from elapsed time, so pausing never causes a jump.
 */
export function createAtmosphere() {
  let width = 0;
  let height = 0;
  let unit = 1;
  let ambient = null;
  let mistSheets = [];
  let lowMist = null;
  let motes = [];
  let orbs = [];
  /* M11-B: derived visual settings; density 1 is the neutral M10 baseline. */
  let density = 1;

  function setVisualParams(params) {
    const next = params.environment.atmosphereDensity;
    if (next === density) return false;
    density = next;
    if (width > 0) {
      motes = buildMotes(width, height, density);
      orbs = buildOrbs(width, height, density);
    }
    return true;
  }

  /* M12-A: pre-filtered variants of the static wash/mist sheets plus the
     orb/mote glow sprites (resolved through the shared sprites.js variant
     cache at draw time). */
  let ambientBaked = null;
  let ambientTarget = null;
  let ambientFilter = null;
  let mistBakedFilter = null;
  let mistTargets = [];
  let lowMistTarget = null;

  function ensureAmbientBaked() {
    const filter = getBakeFilters().environment;
    if (filter === ambientFilter) return;
    ambientFilter = filter;
    if (!filter) {
      ambientBaked = ambient;
      return;
    }
    ambientTarget = bakeCanvasFilterInto(ambientTarget, ambient, filter);
    ambientBaked = ambientTarget;
  }

  function ensureMistBaked() {
    const filter = getBakeFilters().environment;
    if (filter === mistBakedFilter) return;
    mistBakedFilter = filter;
    if (!filter) {
      for (const sheet of mistSheets) sheet.bakedCanvas = sheet.canvas;
      if (lowMist) lowMist.bakedCanvas = lowMist.canvas;
      return;
    }
    for (let i = 0; i < mistSheets.length; i += 1) {
      mistTargets[i] = bakeCanvasFilterInto(mistTargets[i], mistSheets[i].canvas, filter);
      mistSheets[i].bakedCanvas = mistTargets[i];
    }
    if (lowMist) {
      lowMistTarget = bakeCanvasFilterInto(lowMistTarget, lowMist.canvas, filter);
      lowMist.bakedCanvas = lowMistTarget;
    }
  }

  function resize(nextWidth, nextHeight) {
    width = nextWidth;
    height = nextHeight;
    unit = clamp(Math.min(width, height) / 900, 0.62, 1.15);

    if (!ambient) ambient = paintAmbientWash();
    mistSheets = MIST_SHEETS.map((spec) => ({
      ...spec,
      canvas: paintMistSheet(spec.seed, spec.tint, spec.blobs),
    }));
    lowMist = {
      ...LOW_MIST,
      canvas: paintMistSheet(LOW_MIST.seed, LOW_MIST.tint, LOW_MIST.blobs),
    };
    /* Rebuilt sheets invalidate their baked variants. */
    mistBakedFilter = null;
    ambientFilter = null;

    motes = buildMotes(width, height, density);
    orbs = buildOrbs(width, height, density);
  }

  /** Broad, slowly breathing wash of aurora light over mountains and sky. */
  function drawAmbient(ctx, time, alpha) {
    if (!ambient || alpha <= 0.002) return;
    const baking = isSceneBakeEnabled();
    if (baking) ensureAmbientBaked();
    const breathe = 0.86 + 0.14 * Math.sin(time * 0.11 + 0.4);
    ctx.save();
    if (baking) ctx.filter = 'none';
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = clamp(
      alpha * breathe * (1 + (density - 1) * 0.2),
      0,
      1,
    );
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'low';
    ctx.drawImage(baking ? ambientBaked : ambient, 0, 0, width, height);
    ctx.restore();
  }

  function drawSheet(ctx, sheet, time, alpha, pointerX, pointerY, canvasOverride = null) {
    const dw = width * 1.16;
    const dh = height * sheet.height;
    const maxShift = (dw - width) * 0.5 - 1;
    const drift = Math.sin(time * sheet.speed + sheet.phase) * width * sheet.range;
    const dx = (width - dw) * 0.5 + clamp(drift + pointerX * sheet.parallax * unit, -maxShift, maxShift);
    const dy =
      sheet.top * height +
      pointerY * sheet.parallax * 0.35 * unit +
      Math.sin(time * sheet.speed * 0.63 + sheet.phase * 1.4) * 5 * unit;
    const breathe = 0.76 + 0.24 * Math.sin(time * sheet.breatheSpeed + sheet.phase * 0.8);

    ctx.globalAlpha = clamp(
      sheet.alpha * alpha * breathe * (1 + (density - 1) * 0.2),
      0,
      1,
    );
    ctx.drawImage(canvasOverride || sheet.canvas, dx, dy, dw, dh);
  }

  /** Valley mist layered over the mountain feet and meadow, behind the bloom. */
  function drawMist(ctx, time, alpha, pointerX, pointerY) {
    if (!mistSheets.length || alpha <= 0.002) return;
    const baking = isSceneBakeEnabled();
    if (baking) ensureMistBaked();
    ctx.save();
    if (baking) ctx.filter = 'none';
    ctx.globalCompositeOperation = 'screen';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'low';
    for (let i = 0; i < mistSheets.length; i += 1) {
      drawSheet(
        ctx,
        mistSheets[i],
        time,
        alpha,
        pointerX,
        pointerY,
        baking ? mistSheets[i].bakedCanvas : null,
      );
    }
    ctx.restore();
  }

  /** Motes, foreground bokeh and low mist drifting in front of the flowers. */
  function drawFront(ctx, time, alpha, cursor, pointerX, pointerY, reduceMotion = false) {
    if (!lowMist || alpha <= 0.002) return;

    /* M12-A: with baking enabled every orb/mote/low-mist blit uses a
       pre-filtered sprite or sheet and the layer turns the canvas filter off;
       with baking disabled the original per-operation filter path is kept. */
    const bakeFilter = isSceneBakeEnabled() ? getBakeFilters().environment : '';
    const t = reduceMotion ? 0 : time;
    const px = reduceMotion ? 0 : pointerX;
    const py = reduceMotion ? 0 : pointerY;
    const cur = reduceMotion ? null : cursor;
    const hasCursor = cur && cur.power > 0.001;

    ctx.save();
    if (bakeFilter) ctx.filter = 'none';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'low';

    /* Large, out-of-focus orbs of light. */
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < orbs.length; i += 1) {
      const orb = orbs[i];
      const ny = wrap01(orb.y - t * orb.rise);
      const edge = Math.min(1, ny * 10, (1 - ny) * 12);
      if (edge <= 0.01) continue;
      const nx = orb.x + Math.sin(t * orb.swaySpeed + orb.phase) * orb.sway + px * 0.022 * orb.depth;
      const x = nx * width + px * 8 * unit * orb.depth;
      const y = (0.3 + ny * 0.76) * height + py * 5 * unit * orb.depth;
      const pulse = 0.72 + 0.28 * Math.sin(t * orb.pulseSpeed + orb.phase * 1.3);
      const size = orb.size * (0.9 + 0.14 * pulse);
      ctx.globalAlpha = clamp(orb.alpha * pulse * alpha * edge, 0, 1);
      ctx.drawImage(
        bakeFilter ? glowSprite(orb.tint, bakeFilter) : orb.sprite,
        x - size * 0.5,
        y - size * 0.5,
        size,
        size,
      );
    }

    /* Rising spores of light that answer the pointer gently. */
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < motes.length; i += 1) {
      const mote = motes[i];
      const ny = wrap01(mote.y - t * mote.rise);
      const edge = Math.min(1, ny * 9, (1 - ny) * 11);
      if (edge <= 0.01) continue;

      const along = 0.26 + ny * 0.8;
      let nx = mote.x + Math.sin(t * mote.swaySpeed + mote.phase) * mote.sway + px * 0.02 * mote.depth;
      let x = nx * width + px * 9 * unit * mote.depth;
      let y = (along + Math.sin(t * mote.swaySpeed * 0.8 + mote.hover) * 0.012) * height + py * 6 * unit * mote.depth;

      if (hasCursor) {
        const dx = cur.x - x;
        const dy = cur.y - y;
        const reach = cur.reach * 1.05;
        const d2 = dx * dx + dy * dy;
        if (d2 < reach * reach && d2 > 0.01) {
          const d = Math.sqrt(d2);
          const falloff = 1 - d / reach;
          const pull = falloff * falloff * cur.power * cur.pull * 0.85;
          const toward = pull / d;
          const swirl = toward * 0.42;
          x += dx * toward - dy * swirl;
          y += dy * toward + dx * swirl;
        }
      }

      const twinkle = 0.34 + 0.66 * Math.pow(0.5 + 0.5 * Math.sin(t * mote.speed + mote.phase), 2.3);
      const xFade = Math.min(1, Math.max(0, nx) * 24, (1 - Math.max(0, nx)) * 24);
      const alphaMote = mote.alpha * twinkle * alpha * edge * clamp(xFade, 0, 1);
      if (alphaMote < 0.012) continue;
      const size = mote.size * (0.72 + 0.32 * twinkle);
      ctx.globalAlpha = clamp(alphaMote, 0, 1);
      ctx.drawImage(
        bakeFilter ? glowSprite(mote.tint, bakeFilter) : mote.sprite,
        x - size * 0.5,
        y - size * 0.5,
        size,
        size,
      );
    }

    /* Low ground mist pooling around the foreground stems, baked like the
       valley mist. */
    ctx.globalCompositeOperation = 'screen';
    if (isSceneBakeEnabled()) {
      ensureMistBaked();
      drawSheet(ctx, lowMist, t, alpha * 0.82, px, py, lowMist.bakedCanvas);
    } else {
      drawSheet(ctx, lowMist, t, alpha * 0.82, px, py);
    }

    ctx.restore();
  }

  return { resize, setVisualParams, drawAmbient, drawMist, drawFront };
}
