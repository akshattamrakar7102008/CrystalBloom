import { clamp, createNoise1D, fbm1D } from '../core/random.js?v=9';
import { flowerLayoutFor } from './flower.js?v=18';
import { mixColor, rgba } from './palette.js?v=10';
import {
  bakeCanvasFilterInto,
  getBakeFilters,
  isSceneBakeEnabled,
} from './sprite-bake.js?v=3';

const OVERSCAN = 1.07;
const REGION_TOP = 0.14;

/*
 * Five receding ranges. `base` is the elevation of the foot line relative to
 * the flower's horizon anchor, `amp` scales relief by the bloom radius. Far
 * ranges are cool, hazy blue; near ranges settle into deep indigo and violet.
 */
const RANGES = Object.freeze([
  {
    seed: 0x1a2b3c,
    base: -0.025,
    amp: 0.64,
    offset: 3.1,
    detail: 0.045,
    detailFreq: 9.5,
    exponent: [1.65, 2.05],
    lit: [152, 180, 242],
    top: [62, 82, 148],
    bottom: [86, 106, 176],
    haze: [140, 178, 250],
    hazeAlpha: 0.34,
    rimAlpha: 0.42,
    alpha: 0.82,
    peaks: [
      [0.03, 0.6, 0.18],
      [0.17, 0.88, 0.15],
      [0.32, 0.6, 0.16],
      [0.66, 0.62, 0.17],
      [0.82, 0.92, 0.15],
      [0.97, 0.64, 0.16],
    ],
  },
  {
    seed: 0x2b3c4d,
    base: 0.02,
    amp: 0.54,
    offset: 11.7,
    detail: 0.046,
    detailFreq: 11.2,
    exponent: [1.7, 2.1],
    lit: [130, 160, 232],
    top: [46, 62, 126],
    bottom: [64, 82, 152],
    haze: [126, 160, 244],
    hazeAlpha: 0.3,
    rimAlpha: 0.4,
    alpha: 0.88,
    peaks: [
      [0.0, 0.62, 0.16],
      [0.1, 0.84, 0.14],
      [0.25, 0.56, 0.15],
      [0.4, 0.42, 0.16],
      [0.6, 0.46, 0.16],
      [0.77, 0.76, 0.15],
      [0.92, 0.6, 0.15],
    ],
  },
  {
    seed: 0x3c4d5e,
    base: 0.072,
    amp: 0.44,
    offset: 23.4,
    detail: 0.046,
    detailFreq: 12.8,
    exponent: [1.75, 2.15],
    lit: [112, 138, 220],
    top: [32, 44, 102],
    bottom: [44, 60, 128],
    haze: [110, 140, 236],
    hazeAlpha: 0.25,
    rimAlpha: 0.36,
    alpha: 0.94,
    peaks: [
      [0.04, 0.62, 0.16],
      [0.19, 0.5, 0.15],
      [0.35, 0.42, 0.16],
      [0.52, 0.34, 0.18],
      [0.69, 0.44, 0.16],
      [0.85, 0.66, 0.15],
      [0.99, 0.5, 0.15],
    ],
  },
  {
    seed: 0x4d5e6f,
    base: 0.122,
    amp: 0.34,
    offset: 37.9,
    detail: 0.044,
    detailFreq: 14.4,
    exponent: [1.8, 2.2],
    lit: [94, 116, 206],
    top: [21, 29, 80],
    bottom: [28, 40, 104],
    haze: [94, 118, 222],
    hazeAlpha: 0.19,
    rimAlpha: 0.32,
    alpha: 0.98,
    peaks: [
      [0.0, 0.52, 0.17],
      [0.15, 0.44, 0.16],
      [0.31, 0.36, 0.16],
      [0.48, 0.28, 0.18],
      [0.65, 0.36, 0.17],
      [0.81, 0.48, 0.16],
      [0.96, 0.38, 0.16],
    ],
  },
  {
    seed: 0x5e6f70,
    base: 0.168,
    amp: 0.24,
    offset: 51.2,
    detail: 0.036,
    detailFreq: 16.2,
    exponent: [1.35, 1.6],
    lit: [78, 96, 190],
    top: [12, 17, 52],
    bottom: [14, 22, 64],
    haze: [80, 100, 204],
    hazeAlpha: 0.13,
    rimAlpha: 0.28,
    alpha: 1,
    peaks: [
      [0.04, 0.66, 0.22],
      [0.2, 0.5, 0.22],
      [0.36, 0.4, 0.22],
      [0.52, 0.32, 0.24],
      [0.68, 0.44, 0.22],
      [0.84, 0.6, 0.22],
      [0.99, 0.46, 0.2],
    ],
  },
]);

function hash01(value) {
  const s = Math.sin(value * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Expands a handful of hand-placed summits into a natural range: every summit
 * grows a lower shoulder on either side, like real twin peaks and buttresses.
 * Each gets its own sharpness and a slight asymmetric skew.
 */
function buildPeaks(list, seed, exponentRange) {
  const peaks = [];
  const [eMin, eMax] = exponentRange;

  for (let i = 0; i < list.length; i += 1) {
    const [c, h, w] = list[i];
    const rock = hash01(seed * 0.13 + i * 7.31);
    const rock2 = hash01(seed * 0.37 + i * 3.17 + 9.2);
    peaks.push({
      c,
      h,
      wl: w * (0.92 + rock * 0.22),
      wr: w * (0.88 + (1 - rock) * 0.26),
      exp: eMin + (eMax - eMin) * rock2,
      skew: (rock - 0.5) * 0.22,
    });

    const side = i % 2 === 0 ? 1 : -1;
    const shoulderC = c + side * w * (0.56 + rock * 0.18);
    const shoulderH = h * (0.48 + rock * 0.2);
    peaks.push({
      c: shoulderC,
      h: shoulderH,
      wl: w * 0.5,
      wr: w * 0.58,
      exp: eMin + (eMax - eMin) * rock,
      skew: (0.5 - rock) * 0.2,
    });

    if (i % 3 === 0) {
      peaks.push({
        c: c - side * w * 0.74,
        h: h * 0.4,
        wl: w * 0.44,
        wr: w * 0.5,
        exp: eMin + (eMax - eMin) * rock2,
        skew: (rock2 - 0.5) * 0.18,
      });
    }
  }

  return peaks;
}

function peakProfile(u, peaks, noise, offset, detailFreq, detailAmp) {
  let height = 0.12 + 0.06 * fbm1D(noise, u * 2.1 + offset, 2);
  let owner = null;

  for (let i = 0; i < peaks.length; i += 1) {
    const p = peaks[i];
    if (u < p.c - p.wl || u > p.c + p.wr) continue;
    const left = u < p.c;
    const d = left ? (p.c - u) / p.wl : (u - p.c) / p.wr;
    /* Concave flanks fall away from a crisp summit and flare at the foot. */
    const flare = 1 + p.skew * (left ? 0.5 - d : d - 0.5);
    const value = p.h * Math.pow(1 - d, p.exp) * flare;
    if (value > height) {
      height = value;
      owner = p;
    }
  }

  /* Ridged crags ride on the upper slopes without softening the summits. */
  const ridged = 1 - Math.abs(fbm1D(noise, u * detailFreq + offset * 2.7, 2));
  const ridgeWeight = owner ? clamp(0.3 + 0.7 * (height / Math.max(0.001, owner.h)), 0, 1) : 0.4;
  height += (ridged - 0.58) * detailAmp * ridgeWeight;
  return Math.max(0.025, height);
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function buildRange(spec, index, width, height, regionTop, regionH, overW, margin, ridgeLine, radius, bakeDpr) {
  const noise = createNoise1D(spec.seed);
  const peaks = buildPeaks(spec.peaks, index + 3, spec.exponent);
  const amp = radius * spec.amp;
  const baseScreen = ridgeLine + spec.base * height;

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.ceil(overW * bakeDpr));
  canvas.height = Math.max(2, Math.ceil(regionH * bakeDpr));
  const ctx = canvas.getContext('2d');
  ctx.setTransform(bakeDpr, 0, 0, bakeDpr, 0, 0);

  const step = clamp(overW / 420, 3, 6);
  const count = Math.ceil(overW / step) + 1;
  const paths = new Path2D();
  let minY = regionH;

  for (let i = 0; i < count; i += 1) {
    const x = Math.min(overW, i * step);
    const u = (x - margin) / width;
    const hNorm = peakProfile(u, peaks, noise, spec.offset, spec.detailFreq, spec.detail);
    const y = baseScreen - amp * hNorm - regionTop;
    if (i === 0) paths.moveTo(x, y);
    else paths.lineTo(x, y);
    if (y < minY) minY = y;
  }
  paths.lineTo(overW, regionH);
  paths.lineTo(0, regionH);
  paths.closePath();

  /*
   * Two-pass silhouette:
   *   1. fill with the aurora-lit rim colour,
   *   2. fill an offset copy with the deep body gradient while clipped to the
   *      first shape — leaving a variable-width band of light along the upper
   *      left flanks, like a real crest catching sky glow.
   */
  const rimFill = ctx.createLinearGradient(0, Math.max(0, minY), 0, regionH);
  rimFill.addColorStop(0, rgba(spec.lit, 0.8));
  rimFill.addColorStop(0.4, rgba(mixColor(spec.lit, spec.top, 0.62), 0.72));
  rimFill.addColorStop(1, rgba(spec.top, 0.6));
  ctx.fillStyle = rimFill;
  ctx.fill(paths);

  const shift = (0.72 + index * 0.09) * clamp(Math.min(width, height) / 900, 0.72, 1.2);
  const dx = clamp(width * 0.0024, 1.5, 3.6) * shift;
  const dy = clamp(height * 0.002, 1.2, 2.7) * shift;

  ctx.save();
  ctx.clip(paths);
  ctx.translate(dx, dy);

  const body = ctx.createLinearGradient(0, Math.max(-regionTop * 0.3, minY), 0, regionH);
  body.addColorStop(0, rgba(spec.top, 1));
  body.addColorStop(0.5, rgba(mixColor(spec.top, spec.bottom, 0.6), 1));
  body.addColorStop(1, rgba(spec.bottom, 1));
  ctx.fillStyle = body;
  ctx.fill(paths);

  ctx.setTransform(bakeDpr, 0, 0, bakeDpr, 0, 0);

  /* ---- Lit faces, aurora colour bleed and valley haze inside the shape ---- */
  ctx.globalCompositeOperation = 'screen';

  const tall = peaks
    .slice()
    .sort((a, b) => b.h - a.h)
    .slice(0, 4);
  const glowStrength = 1 - index * 0.13;

  for (let i = 0; i < tall.length; i += 1) {
    const p = tall[i];
    const px = margin + p.c * width;
    const py = baseScreen - amp * p.h * 0.6 - regionTop;
    const r = amp * (0.32 + (p.wl + p.wr) * 0.62);
    const tint = mixColor(
      index % 2 === 0 ? [126, 232, 240] : [176, 148, 255],
      spec.lit,
      0.35,
    );
    const light = ctx.createRadialGradient(px, py, 0, px, py, r);
    light.addColorStop(0, rgba(tint, 0.19 * glowStrength));
    light.addColorStop(0.45, rgba(tint, 0.07 * glowStrength));
    light.addColorStop(1, rgba(tint, 0));
    ctx.fillStyle = light;
    ctx.fillRect(px - r, py - r, r * 2, r * 2);
  }

  const sweep = ctx.createLinearGradient(0, minY, overW, regionH * 0.55);
  sweep.addColorStop(0, rgba([116, 234, 238], 0.11 * glowStrength));
  sweep.addColorStop(0.42, rgba([140, 180, 255], 0.02));
  sweep.addColorStop(1, rgba([154, 122, 250], 0.1 * glowStrength));
  ctx.fillStyle = sweep;
  ctx.fillRect(0, 0, overW, regionH);

  /* Mist gathering at the foot of the range. */
  const haze = ctx.createLinearGradient(0, baseScreen - amp * 0.3 - regionTop, 0, regionH);
  haze.addColorStop(0, rgba(spec.haze, 0));
  haze.addColorStop(0.6, rgba(spec.haze, spec.hazeAlpha * 0.38));
  haze.addColorStop(1, rgba(spec.haze, spec.hazeAlpha * 0.85));
  ctx.fillStyle = haze;
  ctx.fillRect(0, 0, overW, regionH);

  ctx.restore();

  /* ---- Faint crest light; keeps silhouettes crisp without outlining them ---- */
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const crest = ctx.createLinearGradient(0, 0, overW, 0);
  crest.addColorStop(0, rgba(spec.lit, spec.rimAlpha * 0.16));
  crest.addColorStop(0.26, rgba(spec.lit, spec.rimAlpha * 0.52));
  crest.addColorStop(0.5, rgba(spec.lit, spec.rimAlpha * 0.24));
  crest.addColorStop(0.76, rgba(spec.lit, spec.rimAlpha * 0.46));
  crest.addColorStop(1, rgba(spec.lit, spec.rimAlpha * 0.15));
  ctx.strokeStyle = crest;
  ctx.lineWidth = 0.9;
  ctx.stroke(paths);
  ctx.restore();

  return { canvas };
}

/**
 * Milestone 4 — layered mountain silhouettes.
 *
 * Each range is generated from seeded value noise plus hand-placed summits and
 * shoulders, then baked once per resize into an overscanned strip with its own
 * gradient, lit flanks, aurora bleed, foot haze and a whisper of crest light.
 * Per frame the ranges are simply composited with independent parallax, so
 * animation stays very cheap.
 */
export function createMountains() {
  let width = 0;
  let height = 0;
  let unit = 1;
  let overW = 0;
  let margin = 0;
  let regionTop = 0;
  let regionH = 0;
  let layers = [];

  /* M12-A: pre-filtered range variants, rebaked only on preset/resize change. */
  let bakedLayers = [];
  let bakedTargets = [];
  let bakedFilter = null;
  let bakedSource = null;

  function ensureBaked() {
    const filter = getBakeFilters().environment;
    if (filter === bakedFilter && bakedSource === layers) return;
    bakedFilter = filter;
    bakedSource = layers;
    if (!filter) {
      bakedLayers = layers.map((layer) => layer.canvas);
      return;
    }
    for (let i = 0; i < layers.length; i += 1) {
      bakedTargets[i] = bakeCanvasFilterInto(bakedTargets[i], layers[i].canvas, filter);
    }
    bakedLayers = bakedTargets.slice(0, layers.length);
  }

  function resize(nextWidth, nextHeight, nextDpr) {
    width = nextWidth;
    height = nextHeight;
    unit = clamp(Math.min(width, height) / 900, 0.6, 1.15);

    const layout = flowerLayoutFor(width, height);
    const ridgeLine = layout.cy + layout.radius * 0.92;

    overW = Math.ceil(width * OVERSCAN);
    margin = (overW - width) * 0.5;
    regionTop = Math.round(height * REGION_TOP);
    regionH = Math.max(2, height - regionTop);

    const bakeDpr = Math.min(Math.max(1, nextDpr), 1.4);

    layers = RANGES.map((spec, index) => ({
      spec,
      index,
      ...buildRange(
        spec,
        index,
        width,
        height,
        regionTop,
        regionH,
        overW,
        margin,
        ridgeLine,
        layout.radius,
        bakeDpr,
      ),
    }));
  }

  /**
   * @param {number} time      Scene time.
   * @param {number} progress  Overall transformation progress (0..1).
   * @param {number} pointerX  Smoothed pointer X (-1..1).
   * @param {number} pointerY  Smoothed pointer Y (-1..1).
   */
  function draw(ctx, time, progress, pointerX, pointerY, presence = 1) {
    if (!layers.length || progress <= 0.001 || presence <= 0.001) return;

    const baking = isSceneBakeEnabled();
    if (baking) ensureBaked();

    ctx.save();
    if (baking) ctx.filter = 'none';
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'low';

    const left = -margin;

    for (let i = 0; i < layers.length; i += 1) {
      const layer = layers[i];
      const depth = i / (layers.length - 1);

      /* Distant ranges resolve first; darker foreground ridges follow. */
      const start = 0.14 + i * 0.075;
      const end = Math.min(0.99, start + 0.5);
      const appear = smoothstep(start, end, progress);
      if (appear <= 0.002) continue;

      const parallax = (2.4 + depth * 11.5) * unit;
      const dx =
        pointerX * parallax +
        Math.sin(time * 0.043 + i * 1.37) * (1.2 + depth * 2.2) * unit;
      const dy =
        pointerY * parallax * 0.46 +
        Math.cos(time * 0.037 + i * 0.9) * (0.7 + depth * 1.1) * unit +
        (1 - appear) * (14 + i * 4) * unit;

      ctx.globalAlpha = appear * layer.spec.alpha * presence;
      ctx.drawImage(baking ? bakedLayers[i] : layer.canvas, left + dx, regionTop + dy, overW, regionH);
    }

    ctx.restore();
  }

  return { resize, draw };
}
