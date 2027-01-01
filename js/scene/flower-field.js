import { clamp, createNoise1D, createRng, fbm1D } from '../core/random.js?v=9';
import { flowerLayoutFor } from './flower.js?v=18';
import { mixColor, rgba } from './palette.js?v=10';
import {
  bakeCanvasFilter,
  bakeCanvasFilterInto,
  getBakeFilters,
  gradeRgba,
  isSceneBakeEnabled,
} from './sprite-bake.js?v=3';
import { flareSprite, glowSprite } from './sprites.js?v=12';

const TAU = Math.PI * 2;
const SPRITE_SIZE = 288;
const SPRITE_CENTER = SPRITE_SIZE * 0.5;
const OVERSCAN = 1.04;
const MEADOW_REGION_TOP = 0.72;

/* ------------------------------------------------------------------ */
/*  Palettes                                                          */
/* ------------------------------------------------------------------ */

const TINT_SPECS = {
  ice: {
    core: [246, 252, 255],
    mid: [150, 214, 255],
    edge: [228, 246, 255],
    dark: [74, 124, 232],
    glow: 'ice',
  },
  cyan: {
    core: [240, 253, 255],
    mid: [102, 232, 250],
    edge: [208, 250, 255],
    dark: [52, 136, 226],
    glow: 'cyan',
  },
  violet: {
    core: [248, 242, 255],
    mid: [174, 152, 255],
    edge: [234, 224, 255],
    dark: [100, 86, 222],
    glow: 'lavender',
  },
  rose: {
    core: [255, 246, 252],
    mid: [255, 172, 220],
    edge: [255, 230, 244],
    dark: [206, 100, 184],
    glow: 'rose',
  },
  turquoise: {
    core: [242, 255, 250],
    mid: [112, 240, 216],
    edge: [216, 255, 246],
    dark: [48, 160, 184],
    glow: 'turquoise',
  },
};

const TINTS = {};
for (const name of Object.keys(TINT_SPECS)) {
  const spec = TINT_SPECS[name];
  TINTS[name] = Object.freeze({
    ...spec,
    stemCore: rgba(mixColor(spec.mid, spec.edge, 0.35), 0.74),
    stemGlow: rgba(spec.mid, 0.2),
    leafFill: rgba(mixColor([18, 52, 94], spec.mid, 0.26), 0.8),
    leafEdge: rgba(mixColor(spec.mid, spec.edge, 0.3), 0.44),
    leafVein: rgba(spec.edge, 0.32),
  });
}
Object.freeze(TINTS);

/* M12-A: JS-graded stem/leaf colours for the active bloom filter. Keeps the
   procedural strokes off the GPU per-operation filter path. One generation is
   cached so dragging a hue slider cannot grow the table. */
let gradedTintFilter = null;
let gradedTints = null;

function gradedTintFor(name, filter) {
  if (filter !== gradedTintFilter) {
    gradedTintFilter = filter;
    gradedTints = Object.create(null);
  }
  let tint = gradedTints[name];
  if (!tint) {
    const spec = TINT_SPECS[name];
    tint = Object.freeze({
      ...TINTS[name],
      stemCore: gradeRgba(filter, mixColor(spec.mid, spec.edge, 0.35), 0.74),
      stemGlow: gradeRgba(filter, spec.mid, 0.2),
      leafFill: gradeRgba(filter, mixColor([18, 52, 94], spec.mid, 0.26), 0.8),
      leafEdge: gradeRgba(filter, mixColor(spec.mid, spec.edge, 0.3), 0.44),
      leafVein: gradeRgba(filter, spec.edge, 0.32),
    });
    gradedTints[name] = tint;
  }
  return tint;
}

const BACK_WEIGHTS = [
  ['ice', 0.24],
  ['cyan', 0.22],
  ['violet', 0.2],
  ['turquoise', 0.2],
  ['rose', 0.14],
];

const FRONT_WEIGHTS = [
  ['ice', 0.22],
  ['cyan', 0.2],
  ['violet', 0.24],
  ['turquoise', 0.16],
  ['rose', 0.18],
];

const SPARK_TINTS = ['ice', 'white', 'cyan', 'lavender'];

function pickWeighted(rng, entries) {
  let roll = rng();
  for (const [value, weight] of entries) {
    roll -= weight;
    if (roll <= 0) return value;
  }
  return entries[entries.length - 1][0];
}

/* ------------------------------------------------------------------ */
/*  Blossom sprites (painted once per variant + tint)                 */
/* ------------------------------------------------------------------ */

const BLOSSOM_VARIANTS = [
  /* 0 — star lily: six tall outer petals with a smaller inner whorl. */
  { outer: 6, outerL: 104, outerW: 35, inner: 6, innerL: 70, innerW: 25, innerOffset: Math.PI / 6 },
  /* 1 — lotus: eight broad petals in two overlapping rings. */
  { outer: 8, outerL: 99, outerW: 45, inner: 8, innerL: 66, innerW: 29, innerOffset: Math.PI / 8 },
  /* 2 — star blossom: ten slender rays with a five-petal heart. */
  { outer: 10, outerL: 106, outerW: 22.5, inner: 5, innerL: 62, innerW: 27, innerOffset: Math.PI / 10 },
];

function petalPath(ctx, L, W) {
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-0.62 * W, -0.2 * L, -0.78 * W, -0.62 * L, -0.22 * W, -0.86 * L);
  ctx.quadraticCurveTo(-0.06 * W, -0.96 * L, 0, -L);
  ctx.quadraticCurveTo(0.06 * W, -0.96 * L, 0.22 * W, -0.86 * L);
  ctx.bezierCurveTo(0.78 * W, -0.62 * L, 0.62 * W, -0.2 * L, 0, 0);
  ctx.closePath();
}

function paintPetal(ctx, L, W, tint, alpha) {
  ctx.save();
  petalPath(ctx, L, W);

  const body = ctx.createLinearGradient(0, 0, 0, -L);
  body.addColorStop(0, rgba(tint.core, 0.96 * alpha));
  body.addColorStop(0.24, rgba(tint.mid, 0.94 * alpha));
  body.addColorStop(0.68, rgba(mixColor(tint.mid, tint.dark, 0.3), 0.88 * alpha));
  body.addColorStop(1, rgba(mixColor(tint.edge, tint.mid, 0.3), 0.94 * alpha));
  ctx.fillStyle = body;
  ctx.fill();

  /* Clipped inner shading gives each petal glassy volume. */
  ctx.save();
  ctx.clip();
  const side = ctx.createLinearGradient(-0.5 * W, 0, 0.95 * W, 0);
  side.addColorStop(0, rgba(tint.core, 0.18));
  side.addColorStop(0.46, rgba(tint.core, 0));
  side.addColorStop(1, rgba(tint.dark, 0.34));
  ctx.fillStyle = side;
  ctx.fillRect(-W, -L * 1.04, W * 2, L * 1.08);

  const vein = ctx.createLinearGradient(0, -L * 0.08, 0, -L * 0.96);
  vein.addColorStop(0, rgba(tint.core, 0));
  vein.addColorStop(0.32, rgba(tint.core, 0.58));
  vein.addColorStop(0.8, rgba(tint.edge, 0.4));
  vein.addColorStop(1, rgba(tint.edge, 0));
  ctx.strokeStyle = vein;
  ctx.lineWidth = Math.max(1, L * 0.018);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, -L * 0.12);
  ctx.quadraticCurveTo(W * 0.06, -L * 0.5, 0, -L * 0.9);
  ctx.stroke();

  const gloss = ctx.createLinearGradient(-W * 0.85, -L * 0.5, 0, -L * 0.78);
  gloss.addColorStop(0, rgba(tint.core, 0.36));
  gloss.addColorStop(1, rgba(tint.core, 0));
  ctx.strokeStyle = gloss;
  ctx.lineWidth = Math.max(1, L * 0.022);
  ctx.beginPath();
  ctx.moveTo(-W * 0.42, -L * 0.38);
  ctx.quadraticCurveTo(-W * 0.5, -L * 0.64, -W * 0.2, -L * 0.82);
  ctx.stroke();
  ctx.restore();

  petalPath(ctx, L, W);
  ctx.strokeStyle = rgba(tint.edge, 0.84 * alpha);
  ctx.lineWidth = Math.max(1.1, L * 0.016);
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();
}

const blossomCache = new Map();

/* M12-A: one generation of pre-filtered blossom variants, evicted when the
   preset grade changes so slider dragging cannot grow the cache. */
let blossomVariantFilter = '';
let blossomVariantKeys = [];

function buildBlossom(variant, tintName) {
  const spec = BLOSSOM_VARIANTS[variant];
  const tint = TINTS[tintName];
  const canvas = document.createElement('canvas');
  canvas.width = SPRITE_SIZE;
  canvas.height = SPRITE_SIZE;
  const ctx = canvas.getContext('2d');
  ctx.translate(SPRITE_CENTER, SPRITE_CENTER);

  /* Soft bloom behind the petals. */
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, 140);
  halo.addColorStop(0, rgba(tint.mid, 0.34));
  halo.addColorStop(0.42, rgba(tint.mid, 0.12));
  halo.addColorStop(1, rgba(tint.mid, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, 140, 0, TAU);
  ctx.fill();
  ctx.restore();

  const outerStep = TAU / spec.outer;
  for (let i = 0; i < spec.outer; i += 1) {
    ctx.save();
    ctx.rotate(i * outerStep);
    paintPetal(ctx, spec.outerL, spec.outerW, tint, 0.96);
    ctx.restore();
  }

  const innerStep = TAU / spec.inner;
  for (let i = 0; i < spec.inner; i += 1) {
    ctx.save();
    ctx.rotate(i * innerStep + spec.innerOffset);
    paintPetal(ctx, spec.innerL, spec.innerW, tint, 0.98);
    ctx.restore();
  }

  /* Luminous heart, bright pearl and tiny anthers. */
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  const heart = ctx.createRadialGradient(0, 0, 0, 0, 0, 48);
  heart.addColorStop(0, rgba(tint.core, 1));
  heart.addColorStop(0.16, rgba(tint.core, 0.96));
  heart.addColorStop(0.34, rgba(tint.mid, 0.72));
  heart.addColorStop(0.62, rgba(tint.mid, 0.28));
  heart.addColorStop(1, rgba(tint.mid, 0));
  ctx.fillStyle = heart;
  ctx.beginPath();
  ctx.arc(0, 0, 48, 0, TAU);
  ctx.fill();

  const pearl = ctx.createRadialGradient(0, 0, 0, 0, 0, 11);
  pearl.addColorStop(0, 'rgba(255, 255, 255, 1)');
  pearl.addColorStop(0.5, rgba(tint.core, 0.7));
  pearl.addColorStop(1, rgba(tint.core, 0));
  ctx.fillStyle = pearl;
  ctx.beginPath();
  ctx.arc(0, 0, 11, 0, TAU);
  ctx.fill();

  const stamens = spec.inner + 2;
  for (let i = 0; i < stamens; i += 1) {
    const angle = (i / stamens) * TAU + 0.4;
    const radius = 17 + (i % 3) * 3.6;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    const dot = 2 + (i % 2) * 0.7;
    ctx.fillStyle = rgba(tint.edge, 0.9);
    ctx.beginPath();
    ctx.arc(x, y, dot, 0, TAU);
    ctx.fill();
    ctx.fillStyle = rgba(tint.mid, 0.22);
    ctx.beginPath();
    ctx.arc(x, y, dot * 2.4, 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  return canvas;
}

function blossomSprite(variant, tintName, filter = '') {
  const key = `${variant}:${tintName}`;
  let sprite = blossomCache.get(key);
  if (!sprite) {
    sprite = buildBlossom(variant, tintName);
    blossomCache.set(key, sprite);
  }
  if (!filter) return sprite;
  if (filter !== blossomVariantFilter) {
    for (const variantKey of blossomVariantKeys) blossomCache.delete(variantKey);
    blossomVariantKeys = [];
    blossomVariantFilter = filter;
  }
  const variantKey = `${key}|${filter}`;
  let baked = blossomCache.get(variantKey);
  if (!baked) {
    baked = bakeCanvasFilter(sprite, filter);
    blossomCache.set(variantKey, baked);
    blossomVariantKeys.push(variantKey);
  }
  return baked;
}

/* ------------------------------------------------------------------ */
/*  Meadow ground                                                     */
/* ------------------------------------------------------------------ */

const meadowNoise = createNoise1D(0x6d3ad0);

function meadowBaseFor(layout, height) {
  return Math.min(height * 0.87, layout.cy + layout.radius * 0.92 + height * 0.225);
}

/** Screen-space height of the rolling meadow crest at normalised x = u. */
function meadowSurface(u, base, amp) {
  const roll = fbm1D(meadowNoise, u * 3.1 + 1.7, 3);
  const swell =
    Math.sin(u * Math.PI * 2.6 + 0.5) * 0.34 +
    Math.sin(u * Math.PI * 4.3 + 2.1) * 0.16;
  const edge = Math.pow(Math.min(1, Math.abs(u - 0.5) * 2), 2);
  return base - amp * (0.72 * roll + 0.42 * swell + 0.34 * edge);
}

function buildMeadow(width, height, dpr, base, amp, regionTopFraction = MEADOW_REGION_TOP) {
  const overW = Math.ceil(width * OVERSCAN);
  const margin = (overW - width) * 0.5;
  const regionTop = Math.round(height * regionTopFraction);
  const regionH = Math.max(2, height - regionTop);
  const bakeDpr = Math.min(Math.max(1, dpr), 1.4);

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.ceil(overW * bakeDpr));
  canvas.height = Math.max(2, Math.ceil(regionH * bakeDpr));
  const ctx = canvas.getContext('2d');
  ctx.setTransform(bakeDpr, 0, 0, bakeDpr, 0, 0);

  const step = clamp(overW / 320, 3, 7);
  const count = Math.ceil(overW / step) + 1;
  const xs = new Float32Array(count);
  const ys = new Float32Array(count);
  let minY = regionH;

  for (let i = 0; i < count; i += 1) {
    const x = Math.min(overW, i * step);
    const u = (x - margin) / width;
    const y = meadowSurface(u, base, amp) - regionTop;
    xs[i] = x;
    ys[i] = y;
    if (y < minY) minY = y;
  }

  ctx.beginPath();
  ctx.moveTo(xs[0], ys[0]);
  for (let i = 1; i < count; i += 1) ctx.lineTo(xs[i], ys[i]);
  ctx.lineTo(overW, regionH);
  ctx.lineTo(0, regionH);
  ctx.closePath();

  const fill = ctx.createLinearGradient(0, Math.max(0, minY), 0, regionH);
  fill.addColorStop(0, 'rgba(34, 58, 124, 0.97)');
  fill.addColorStop(0.26, 'rgba(18, 32, 80, 0.985)');
  fill.addColorStop(0.62, 'rgba(10, 18, 50, 0.995)');
  fill.addColorStop(1, 'rgba(4, 8, 24, 1)');
  ctx.fillStyle = fill;
  ctx.fill();

  /* Light, dew and texture live inside the silhouette. */
  ctx.save();
  ctx.clip();

  const sheen = ctx.createLinearGradient(0, minY, 0, minY + regionH * 0.42);
  sheen.addColorStop(0, 'rgba(112, 214, 238, 0.22)');
  sheen.addColorStop(0.4, 'rgba(84, 136, 236, 0.07)');
  sheen.addColorStop(1, 'rgba(60, 80, 200, 0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, overW, regionH);

  const pools = [
    { u: 0.16, r: 0.3, color: [96, 224, 236], alpha: 0.1 },
    { u: 0.84, r: 0.32, color: [150, 116, 250], alpha: 0.11 },
    { u: 0.5, r: 0.26, color: [88, 160, 250], alpha: 0.07 },
  ];
  ctx.globalCompositeOperation = 'screen';
  for (const pool of pools) {
    const px = margin + pool.u * width;
    const py = minY + regionH * 0.16;
    const radius = pool.r * width;
    const glow = ctx.createRadialGradient(px, py, 0, px, py, radius);
    glow.addColorStop(0, rgba(pool.color, pool.alpha));
    glow.addColorStop(0.5, rgba(pool.color, pool.alpha * 0.35));
    glow.addColorStop(1, rgba(pool.color, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(px - radius, py - radius, radius * 2, radius * 2);
  }
  ctx.globalCompositeOperation = 'source-over';

  /* Resting dew lights scattered across the field. */
  const rng = createRng(0xdeaf10);
  const dewCount = Math.round(170 * clamp(width / 1200, 0.55, 1.3));
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < dewCount; i += 1) {
    const x = rng() * overW;
    const u = (x - margin) / width;
    const ridge = meadowSurface(u, base, amp) - regionTop;
    const depth = Math.pow(rng(), 1.35);
    const y = ridge + 3 + depth * (regionH - ridge - 3);
    const roll = rng();
    const tint = roll < 0.32 ? [170, 240, 255] : roll < 0.58 ? [140, 200, 255] : roll < 0.8 ? [196, 182, 255] : roll < 0.92 ? [130, 244, 224] : [255, 190, 230];
    const size = 0.6 + rng() * 1.25 + depth * 0.6;
    ctx.fillStyle = rgba(tint, 0.16 + rng() * 0.42);
    ctx.beginPath();
    ctx.arc(x, y, size, 0, TAU);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';

  /* Short grass blades catching light along the crest. */
  ctx.lineCap = 'round';
  const bladeCount = Math.round(overW / 5.6);
  for (let i = 0; i < bladeCount; i += 1) {
    const x = rng() * overW;
    const u = (x - margin) / width;
    const ridge = meadowSurface(u, base, amp) - regionTop;
    const y = ridge + 2 + rng() * rng() * 30;
    const len = 6 + rng() * 15;
    const bend = (rng() - 0.5) * len * 0.8;
    const roll = rng();
    const tint = roll < 0.45 ? [110, 190, 226] : roll < 0.8 ? [126, 134, 236] : [110, 220, 212];
    ctx.strokeStyle = rgba(tint, 0.15 + rng() * 0.32);
    ctx.lineWidth = 0.8 + rng() * 0.7;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + bend * 0.4, y - len * 0.6, x + bend, y - len);
    ctx.stroke();
  }

  ctx.restore();

  /* Pale aurora rim light tracing the meadow horizon. */
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.lineJoin = 'round';
  const rim = ctx.createLinearGradient(0, 0, overW, 0);
  rim.addColorStop(0, 'rgba(132, 206, 255, 0.2)');
  rim.addColorStop(0.22, 'rgba(170, 232, 255, 0.55)');
  rim.addColorStop(0.48, 'rgba(132, 200, 255, 0.34)');
  rim.addColorStop(0.74, 'rgba(188, 172, 255, 0.52)');
  rim.addColorStop(1, 'rgba(140, 196, 255, 0.2)');
  ctx.strokeStyle = rim;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(xs[0], ys[0]);
  for (let i = 1; i < count; i += 1) ctx.lineTo(xs[i], ys[i]);
  ctx.stroke();
  ctx.restore();

  return { canvas, overW, margin, regionTop, regionH, bakeDpr };
}

/* ------------------------------------------------------------------ */
/*  Flower construction                                               */
/* ------------------------------------------------------------------ */

function createFlower(rng, options) {
  const { u, back, depth, h, alpha, variant, tintName, rootType, rootOffset, rootY } = options;
  const tint = TINTS[tintName];
  const blosSize = h * (back ? 0.74 : 0.64) * (0.9 + rng() * 0.16);

  let side = null;
  if (rng() < (back ? 0.44 : 0.72)) {
    const sideVariant = rng() < 0.55 ? 2 : variant === 1 ? 0 : 1;
    const sideTintName = pickWeighted(rng, BACK_WEIGHTS);
    const sideTint = TINTS[sideTintName];
    side = {
      t: 0.4 + rng() * 0.16,
      side: rng() < 0.5 ? -1 : 1,
      reach: (0.21 + rng() * 0.13) * (back ? 0.95 : 1.12),
      lift: 0.15 + rng() * 0.1,
      size: blosSize * (0.44 + rng() * 0.14),
      phase: rng() * TAU,
      sprite: blossomSprite(sideVariant, sideTintName),
      glow: glowSprite(sideTint.glow),
      /* M12-A: identity for draw-time baked-variant resolution. */
      spriteVariant: sideVariant,
      tintName: sideTintName,
      glowTint: sideTint.glow,
    };
  }

  const leafCount = back ? (rng() < 0.55 ? 1 : 2) : 2 + (rng() < 0.35 ? 1 : 0);
  const leaves = [];
  let leafSide = rng() < 0.5 ? -1 : 1;
  for (let i = 0; i < leafCount; i += 1) {
    const t = Math.min(0.74, 0.2 + i * 0.2 + rng() * 0.1);
    const len = h * (0.2 + rng() * 0.11) * (back ? 0.94 : 1.06);
    leaves.push({
      t,
      side: leafSide,
      len,
      wid: len * (0.2 + rng() * 0.06),
    });
    leafSide = -leafSide;
  }

  const sparkles = [];
  if (!back) {
    const count = blosSize > 92 ? 2 : 1;
    for (let i = 0; i < count; i += 1) {
      const sparkTint = SPARK_TINTS[Math.floor(rng() * SPARK_TINTS.length)];
      sparkles.push({
        orbit: blosSize * (0.62 + rng() * 0.28),
        speed: (rng() < 0.5 ? -1 : 1) * (0.22 + rng() * 0.3),
        phase: rng() * TAU,
        twinkleSpeed: 0.9 + rng() * 1.3,
        size: (10 + rng() * 12) * (blosSize > 92 ? 1.15 : 0.9),
        sprite: flareSprite(sparkTint),
        sparkTint,
      });
    }
  }

  return {
    u,
    back,
    depth,
    rootType,
    rootOffset,
    rootY,
    h,
    alpha,
    tint,
    sprite: blossomSprite(variant, tintName),
    glow: glowSprite(tint.glow),
    /* M12-A: identity for draw-time baked-variant resolution. */
    spriteVariant: variant,
    tintName,
    glowTint: tint.glow,
    blosSize,
    glowSize: blosSize * (2.05 + rng() * 0.3),
    glowAlpha: (back ? 0.3 : 0.42) + rng() * 0.18,
    glowSpeed: 0.55 + rng() * 0.65,
    glowPhase: rng() * TAU,
    phase: rng() * TAU,
    swayAmp: (back ? 0.028 : 0.038) + rng() * 0.03,
    swaySpeed: 0.38 + rng() * 0.36,
    lean: (u - 0.5) * (back ? 0.13 : 0.25) + (rng() - 0.5) * 0.05,
    bend: (rng() - 0.5) * 0.07,
    pointerLean: (back ? 0.012 : 0.022) + depth * 0.022,
    stemWidth: clamp(h * 0.014, 1.05, 2.1) * (back ? 0.9 : 1),
    leaves,
    side,
    sparkles,
  };
}

function buildBackFlowers(width, height) {
  const rng = createRng(0x0f10e5);
  const count = clamp(Math.round(width / 78), 9, 22);
  const minH = Math.max(42, Math.min(width, height) * 0.058);
  const maxH = Math.max(70, height * 0.115);
  const flowers = [];

  for (let i = 0; i < count; i += 1) {
    const u = clamp((i + 0.15 + rng() * 0.7) / count, 0.025, 0.975);
    const depth = rng();
    const rootOffset = (0.1 + depth * 0.66) * height * 0.05;
    const h = (minH + (maxH - minH) * (0.28 + depth * 0.72)) * (0.84 + rng() * 0.34);
    const variantRoll = rng();
    const variant = variantRoll < 0.42 ? 0 : variantRoll < 0.72 ? 1 : 2;
    const alpha = clamp(0.52 + depth * 0.26 + rng() * 0.12, 0.5, 0.94);

    flowers.push(
      createFlower(rng, {
        u,
        back: true,
        depth,
        h,
        alpha,
        variant,
        tintName: pickWeighted(rng, BACK_WEIGHTS),
        rootType: 'surface',
        rootOffset,
        rootY: 0,
      }),
    );
  }

  /* Smaller, higher flowers sit farther back, so paint them first. */
  flowers.sort((a, b) => a.h - b.h);
  return flowers;
}

function buildFrontFlowers(width, height) {
  const rng = createRng(0xf20a77);
  const narrow = width < 520;
  const sideCount = narrow ? 2 : 3;
  const flowers = [];

  for (const side of [-1, 1]) {
    for (let j = 0; j < sideCount; j += 1) {
      const edgeDist = narrow ? (j === 0 ? 0.055 : 0.168) : 0.05 + j * 0.083;
      const u = clamp(0.5 + side * (0.5 - edgeDist) + (rng() - 0.5) * 0.016, 0.02, 0.98);
      const baseH = narrow
        ? j === 0
          ? 0.19
          : 0.128
        : j === 0
          ? 0.245
          : j === 1
            ? 0.176
            : 0.122;
      const h = height * baseH * (0.92 + rng() * 0.18) * (narrow ? 1.04 : 1);
      const variantRoll = rng();
      const variant = j === sideCount - 1 ? (variantRoll < 0.62 ? 2 : 0) : variantRoll < 0.55 ? 0 : 1;
      const alpha = j === 0 ? 0.93 + rng() * 0.07 : 0.86 + rng() * 0.1;
      const rootY = height + height * (0.015 + rng() * 0.03);

      flowers.push(
        createFlower(rng, {
          u,
          back: false,
          depth: 1 - j * 0.22,
          h,
          alpha,
          variant,
          tintName: pickWeighted(rng, FRONT_WEIGHTS),
          rootType: 'front',
          rootOffset: 0,
          rootY,
        }),
      );
    }
  }

  /* A few small blossoms keep the bottom-centre alive without hiding the bloom. */
  const centers = narrow ? [0.505] : [0.412, 0.588];
  for (let i = 0; i < centers.length; i += 1) {
    const u = centers[i] + (rng() - 0.5) * 0.03;
    const h = height * (narrow ? 0.072 : 0.074 + i * 0.012) * (0.9 + rng() * 0.2);
    const variant = rng() < 0.68 ? 2 : 0;
    flowers.push(
      createFlower(rng, {
        u,
        back: false,
        depth: 0.42,
        h,
        alpha: 0.8 + rng() * 0.12,
        variant,
        tintName: pickWeighted(rng, BACK_WEIGHTS),
        rootType: 'front',
        rootOffset: 0,
        rootY: height + 4 + rng() * 8,
      }),
    );
  }

  flowers.sort((a, b) => a.h - b.h);
  return flowers;
}

/* ------------------------------------------------------------------ */
/*  Drawing                                                           */
/* ------------------------------------------------------------------ */

function drawBlossom(
  ctx,
  x,
  y,
  rot,
  size,
  sprite,
  glow,
  glowAlpha,
  glowSize,
  baseAlpha,
  pulse,
  boost,
  glowMul = 1,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);

  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = clamp(
    baseAlpha * glowAlpha * pulse * (1 + boost * 1.15) * glowMul,
    0,
    1,
  );
  const litGlowSize = glowSize * (1 + (glowMul - 1) * 0.5);
  ctx.drawImage(glow, -litGlowSize * 0.5, -litGlowSize * 0.5, litGlowSize, litGlowSize);

  ctx.globalCompositeOperation = 'source-over';
  const scale = 1 + boost * 0.03;
  const drawSize = size * scale;
  ctx.globalAlpha = clamp(baseAlpha * (0.9 + 0.1 * pulse), 0, 1);
  ctx.drawImage(sprite, -drawSize * 0.5, -drawSize * 0.5, drawSize, drawSize);
  ctx.restore();
}

function drawFlower(ctx, flower, time, rootX, rootY, baseAlpha, pointerX, cursor, glowMul = 1) {
  const sway =
    Math.sin(time * flower.swaySpeed + flower.phase) * flower.swayAmp +
    Math.sin(time * flower.swaySpeed * 0.43 + flower.phase * 1.7) * flower.swayAmp * 0.45;
  const lean = flower.lean + sway + pointerX * flower.pointerLean;
  const h = flower.h;
  let tipX = Math.sin(lean) * h;
  let tipY = -Math.cos(lean) * h;
  const cpX = tipX * 0.2 + flower.bend * h;
  const cpY = tipY * 0.58;

  let boost = 0;
  if (cursor && cursor.power > 0.001) {
    const reach = cursor.reach * 1.2;
    const dx = cursor.x - (rootX + tipX);
    const dy = cursor.y - (rootY + tipY);
    const d2 = dx * dx + dy * dy;
    if (d2 < reach * reach) {
      const prox = 1 - Math.sqrt(d2) / reach;
      boost = prox * prox * cursor.power;
      tipX += dx * 0.055 * boost;
      tipY += dy * 0.04 * boost;
    }
  }

  const rot =
    Math.atan2(tipX - cpX, -(tipY - cpY)) +
    Math.sin(time * flower.swaySpeed * 1.4 + flower.phase * 1.3) * 0.045;

  /* M12-A: when baking is enabled the procedural strokes paint JS-graded
     colours under filter = 'none' instead of paying a GPU filter pass per
     stroke; sprite blits use pre-baked filter variants. With baking disabled
     the original per-operation filtered path is preserved untouched. */
  const bakeFilter = isSceneBakeEnabled() ? getBakeFilters().flower : '';
  const tint = bakeFilter ? gradedTintFor(flower.tintName, bakeFilter) : flower.tint;

  ctx.save();
  ctx.translate(rootX, rootY);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = baseAlpha;
  if (bakeFilter) ctx.filter = 'none';

  /* Stem: a soft additive halo under a crisp luminous core. */
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = tint.stemGlow;
  ctx.lineWidth = flower.stemWidth * 3.4;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(cpX, cpY, tipX, tipY);
  ctx.stroke();

  ctx.globalCompositeOperation = 'source-over';
  ctx.strokeStyle = tint.stemCore;
  ctx.lineWidth = flower.stemWidth;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(cpX, cpY, tipX, tipY);
  ctx.stroke();

  /* Leaves follow the local tangent of the curved stem. */
  const leaves = flower.leaves;
  for (let i = 0; i < leaves.length; i += 1) {
    const leaf = leaves[i];
    const t = leaf.t;
    const it = 1 - t;
    const px = 2 * it * t * cpX + t * t * tipX;
    const py = 2 * it * t * cpY + t * t * tipY;
    const tx = 2 * it * cpX + 2 * t * (tipX - cpX);
    const ty = 2 * it * cpY + 2 * t * (tipY - cpY);
    const flutter = Math.sin(time * flower.swaySpeed * 0.8 + flower.phase + i * 1.7) * 0.07;
    const len = leaf.len;
    const wid = leaf.wid;

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(Math.atan2(ty, tx) + leaf.side * (0.98 + flutter));
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(len * 0.22, -wid, len * 0.68, -wid * 0.86, len, -len * 0.03);
    ctx.bezierCurveTo(len * 0.68, wid * 0.58, len * 0.26, wid * 0.6, 0, 0);
    ctx.closePath();
    ctx.fillStyle = tint.leafFill;
    ctx.fill();
    ctx.strokeStyle = tint.leafEdge;
    ctx.lineWidth = Math.max(0.7, len * 0.014);
    ctx.stroke();
    ctx.strokeStyle = tint.leafVein;
    ctx.lineWidth = Math.max(0.6, len * 0.012);
    ctx.beginPath();
    ctx.moveTo(len * 0.08, 0);
    ctx.quadraticCurveTo(len * 0.5, -len * 0.06, len * 0.9, -len * 0.025);
    ctx.stroke();
    ctx.restore();
  }

  /* Optional side shoot carrying a smaller companion blossom. */
  if (flower.side) {
    const side = flower.side;
    const t = side.t;
    const it = 1 - t;
    const bx = 2 * it * t * cpX + t * t * tipX;
    const by = 2 * it * t * cpY + t * t * tipY;
    const flutter = Math.sin(time * flower.swaySpeed * 0.9 + side.phase) * 0.025;
    const ex = bx + side.side * h * side.reach + tipX * 0.02;
    const ey = by - h * (side.lift + flutter);
    const bcx = bx + side.side * h * side.reach * 0.76;
    const bcy = by + h * 0.015;

    ctx.globalAlpha = baseAlpha;
    ctx.strokeStyle = tint.stemCore;
    ctx.lineWidth = flower.stemWidth * 0.72;
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.quadraticCurveTo(bcx, bcy, ex, ey);
    ctx.stroke();

    /* Side-shoot stem painted: switch to baked blossom sprites only. */
    if (bakeFilter) ctx.filter = 'none';

    const sideRot =
      Math.atan2(ex - bcx, -(ey - bcy)) +
      Math.sin(time * flower.swaySpeed * 1.2 + side.phase) * 0.07;
    const sidePulse =
      0.76 +
      0.2 * Math.sin(time * flower.glowSpeed * 0.9 + side.phase) +
      0.06 * Math.sin(time * flower.glowSpeed * 0.4 + side.phase * 2.1);
    drawBlossom(
      ctx,
      ex,
      ey,
      sideRot,
      side.size,
      bakeFilter ? blossomSprite(side.spriteVariant, side.tintName, bakeFilter) : side.sprite,
      bakeFilter ? glowSprite(side.glowTint, bakeFilter) : side.glow,
      flower.glowAlpha * 0.85,
      side.size * 2.1,
      baseAlpha,
      sidePulse,
      boost,
      glowMul,
    );
  }

  const pulse =
    0.76 +
    0.2 * Math.sin(time * flower.glowSpeed + flower.glowPhase) +
    0.06 * Math.sin(time * flower.glowSpeed * 0.47 + flower.glowPhase * 1.9);
  if (bakeFilter) ctx.filter = 'none';
  drawBlossom(
    ctx,
    tipX,
    tipY,
    rot,
    flower.blosSize,
    bakeFilter ? blossomSprite(flower.spriteVariant, flower.tintName, bakeFilter) : flower.sprite,
    bakeFilter ? glowSprite(flower.glowTint, bakeFilter) : flower.glow,
    flower.glowAlpha,
    flower.glowSize,
    baseAlpha,
    pulse,
    boost,
    glowMul,
  );

  /* Slow orbiting glints make the nearest blossoms feel alive. */
  const sparkles = flower.sparkles;
  if (sparkles.length) {
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < sparkles.length; i += 1) {
      const sp = sparkles[i];
      const angle = time * sp.speed + sp.phase;
      const sx = tipX + Math.cos(angle) * sp.orbit * 0.78 + Math.sin(angle * 0.71) * 4;
      const sy = tipY + Math.sin(angle) * sp.orbit * 0.46 - flower.blosSize * 0.1;
      const twinkle = Math.pow(0.5 + 0.5 * Math.sin(time * sp.twinkleSpeed + sp.phase * 2.3), 2.6);
      const alpha = baseAlpha * (0.18 + 0.82 * twinkle) * (0.62 + boost * 0.6) * glowMul;
      if (alpha < 0.01) continue;
      const size = sp.size * (0.65 + 0.55 * twinkle) * (1 + boost * 0.4);
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.drawImage(
        bakeFilter ? flareSprite(sp.sparkTint, bakeFilter) : sp.sprite,
        sx - size * 0.5,
        sy - size * 0.5,
        size,
        size,
      );
    }
    ctx.globalAlpha = baseAlpha;
  }

  ctx.restore();
}

/**
 * Milestone 4 — magical foreground flower field.
 *
 * A baked rolling meadow supports two populations of luminous flowers:
 *   • back  — small blossoms rooted on the meadow crest, drawn behind the bloom;
 *   • front — larger framing blossoms anchored to the bottom edge, drawn in
 *             front of the crystal flower, always clear of its heart.
 * Every stem is a swaying quadratic curve with tangent-aligned leaves, glowing
 * sprouts and a pre-painted blossom sprite, so the field costs very little.
 */
export function createFlowerField() {
  let width = 0;
  let height = 0;
  let unit = 1;
  let layout = null;
  let meadow = null;
  let meadowBase = 0;
  let meadowAmp = 12;
  let lakeMeadow = null;
  let lakeMeadowBase = 0;
  let lakeMeadowAmp = 12;
  let backFlowers = [];
  let frontFlowers = [];
  /* M11-B: flower glow multiplier; neutral at 1. */
  let visualGlow = 1;

  /* M12-A: pre-filtered variants of the two static meadow sheets. */
  let meadowBaked = null;
  let lakeMeadowBaked = null;
  let meadowTarget = null;
  let lakeMeadowTarget = null;
  let meadowBakedFilter = null;

  function ensureMeadowBaked(filter) {
    if (filter === meadowBakedFilter) return;
    meadowBakedFilter = filter;
    if (!filter) {
      meadowBaked = meadow ? meadow.canvas : null;
      lakeMeadowBaked = lakeMeadow ? lakeMeadow.canvas : null;
      return;
    }
    if (meadow) {
      meadowTarget = bakeCanvasFilterInto(meadowTarget, meadow.canvas, filter);
      meadowBaked = meadowTarget;
    } else {
      meadowBaked = null;
    }
    if (lakeMeadow) {
      lakeMeadowTarget = bakeCanvasFilterInto(lakeMeadowTarget, lakeMeadow.canvas, filter);
      lakeMeadowBaked = lakeMeadowTarget;
    } else {
      lakeMeadowBaked = null;
    }
  }

  function setVisualParams(params) {
    const next = params.flower.glow;
    if (next === visualGlow) return false;
    visualGlow = next;
    return true;
  }

  function resize(nextWidth, nextHeight, _dpr, _quality, nextLayout) {
    width = nextWidth;
    height = nextHeight;
    unit = clamp(Math.min(width, height) / 900, 0.6, 1.1);
    layout = nextLayout ?? flowerLayoutFor(width, height);
    meadowBase = meadowBaseFor(layout, height);
    meadowAmp = clamp(height * 0.03, 12, 30);
    meadow = buildMeadow(width, height, _dpr, meadowBase, meadowAmp);

    /* Milestone 8: a low luminous lake bank keeps the water and mirror clear. */
    lakeMeadowBase = height * 0.985;
    lakeMeadowAmp = clamp(height * 0.016, 8, 18);
    lakeMeadow = buildMeadow(width, height, _dpr, lakeMeadowBase, lakeMeadowAmp, 0.78);

    backFlowers = buildBackFlowers(width, height);
    frontFlowers = buildFrontFlowers(width, height);
    /* Rebuilt meadow sheets invalidate their baked variants. */
    meadowBakedFilter = null;
    meadowBaked = null;
    lakeMeadowBaked = null;
  }

  /** Meadow + back blossoms: composited after the mountains, before the bloom. */
  function drawBack(
    ctx,
    time,
    pointerX,
    pointerY,
    cursor,
    fieldProgress,
    meadowProgress,
    reduceMotion = false,
    lakeMode = false,
    presence = 1,
  ) {
    if (presence <= 0.002) return;
    const useLake = lakeMode && lakeMeadow;
    const activeMeadow = useLake ? lakeMeadow : meadow;
    const activeBase = useLake ? lakeMeadowBase : meadowBase;
    const activeAmp = useLake ? lakeMeadowAmp : meadowAmp;
    if (!activeMeadow) return;
    const t = reduceMotion ? 0 : time;
    const px = reduceMotion ? 0 : pointerX;
    const py = reduceMotion ? 0 : pointerY;
    const cur = reduceMotion ? null : cursor;

    const shiftX = px * 7.5 * unit + Math.sin(t * 0.05) * 1.8 * unit;
    const shiftY = py * 4.2 * unit + Math.cos(t * 0.043) * 1.2 * unit;

    if (meadowProgress > 0.002) {
      const bakeMeadow = isSceneBakeEnabled() ? getBakeFilters().flower : '';
      if (bakeMeadow) ensureMeadowBaked(bakeMeadow);
      ctx.save();
      if (bakeMeadow) ctx.filter = 'none';
      ctx.globalAlpha = clamp(meadowProgress * presence, 0, 1);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'low';
      ctx.drawImage(
        bakeMeadow ? (useLake ? lakeMeadowBaked : meadowBaked) : activeMeadow.canvas,
        -activeMeadow.margin + shiftX,
        activeMeadow.regionTop + shiftY + (1 - meadowProgress) * 16 * unit,
        activeMeadow.overW,
        activeMeadow.regionH,
      );
      ctx.restore();
    }

    if (fieldProgress <= 0.002 || !backFlowers.length) return;

    const rise = (1 - fieldProgress) * 22 * unit;
    for (let i = 0; i < backFlowers.length; i += 1) {
      const flower = backFlowers[i];
      const alpha = flower.alpha * fieldProgress * presence;
      if (alpha <= 0.004) continue;
      const rootX = flower.u * width + shiftX;
      const rootY = meadowSurface(flower.u, activeBase, activeAmp) + flower.rootOffset + shiftY + rise;
      drawFlower(ctx, flower, t, rootX, rootY, alpha, px, cur, visualGlow);
    }
  }

  /** Foreground framing blossoms: composited after the crystal flower. */
  function drawFront(
    ctx,
    time,
    pointerX,
    pointerY,
    cursor,
    fieldProgress,
    reduceMotion = false,
    presence = 1,
  ) {
    if (!frontFlowers.length || fieldProgress <= 0.002 || presence <= 0.002) return;
    const t = reduceMotion ? 0 : time;
    const px = reduceMotion ? 0 : pointerX;
    const py = reduceMotion ? 0 : pointerY;
    const cur = reduceMotion ? null : cursor;

    const shiftX = px * 15 * unit + Math.sin(t * 0.06 + 0.5) * 2.2 * unit;
    const shiftY = py * 6.5 * unit + Math.cos(t * 0.05) * 1.4 * unit + (1 - fieldProgress) * 30 * unit;

    for (let i = 0; i < frontFlowers.length; i += 1) {
      const flower = frontFlowers[i];
      const alpha = flower.alpha * fieldProgress * presence;
      if (alpha <= 0.004) continue;
      const rootX = flower.u * width + shiftX;
      const rootY = flower.rootY + shiftY;
      drawFlower(ctx, flower, t, rootX, rootY, alpha, px, cur, visualGlow);
    }
  }

  return { resize, setVisualParams, drawBack, drawFront };
}
