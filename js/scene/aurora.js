import { clamp } from '../core/random.js?v=9';
import { COLORS, mixColor, rgba } from './palette.js?v=10';
import {
  bakeCanvasFilterInto,
  getBakeFilters,
  isSceneBakeEnabled,
} from './sprite-bake.js?v=3';

const TAU = Math.PI * 2;
const RAY_W = 44;
const RAY_H = 220;
const STRIP_COUNT = 76;

/*
 * Aurora tint triples: the low, bright edge of each curtain, its body, and the
 * cool colour the rays fade into as they climb.
 */
const TINTS = Object.freeze({
  cyan: { low: [152, 246, 255], mid: [86, 198, 255], high: [76, 104, 236] },
  teal: { low: [148, 253, 226], mid: [78, 224, 214], high: [56, 130, 220] },
  violet: { low: [214, 194, 255], mid: [154, 126, 255], high: [94, 86, 228] },
  glacier: { low: [204, 240, 255], mid: [126, 186, 255], high: [96, 110, 240] },
  azure: { low: [176, 248, 255], mid: [110, 168, 255], high: [154, 98, 234] },
});

const RIBBONS = Object.freeze([
  {
    tint: 'glacier',
    y: 0.225,
    slope: -0.04,
    amp: 0.062,
    freq: 0.85,
    speed: 0.058,
    phase: 5.2,
    height: 0.25,
    cx: 0.56,
    span: 0.5,
    driftAmp: 0.05,
    driftSpeed: 0.024,
    alpha: 0.58,
    rays: 54,
    raySpeed: 0.34,
    seed: 2.9,
  },
  {
    tint: 'violet',
    y: 0.275,
    slope: 0.085,
    amp: 0.058,
    freq: 1.05,
    speed: 0.068,
    phase: 4.0,
    height: 0.29,
    cx: 0.74,
    span: 0.33,
    driftAmp: 0.055,
    driftSpeed: 0.03,
    alpha: 0.86,
    rays: 44,
    raySpeed: 0.42,
    seed: 7.7,
  },
  {
    tint: 'cyan',
    y: 0.315,
    slope: -0.1,
    amp: 0.056,
    freq: 1.15,
    speed: 0.082,
    phase: 0.4,
    height: 0.255,
    cx: 0.45,
    span: 0.4,
    driftAmp: 0.065,
    driftSpeed: 0.034,
    alpha: 0.94,
    rays: 48,
    raySpeed: 0.48,
    seed: 1.3,
  },
  {
    tint: 'teal',
    y: 0.375,
    slope: 0.07,
    amp: 0.045,
    freq: 1.4,
    speed: 0.096,
    phase: 2.1,
    height: 0.195,
    cx: 0.29,
    span: 0.3,
    driftAmp: 0.07,
    driftSpeed: 0.04,
    alpha: 0.7,
    rays: 38,
    raySpeed: 0.52,
    seed: 4.2,
  },
  {
    tint: 'azure',
    y: 0.425,
    slope: -0.06,
    amp: 0.05,
    freq: 1.65,
    speed: 0.106,
    phase: 1.2,
    height: 0.155,
    cx: 0.71,
    span: 0.32,
    driftAmp: 0.08,
    driftSpeed: 0.044,
    alpha: 0.58,
    rays: 36,
    raySpeed: 0.58,
    seed: 9.4,
  },
]);

const rayCache = new Map();

/**
 * A single vertical aurora ray: transparent at the top, bright and saturated
 * near the lower curtain edge, tapering to nothing below. Soft side masks let
 * overlapping strips blend into one continuous ribbon.
 */
function raySprite(tintName) {
  let sprite = rayCache.get(tintName);
  if (sprite) return sprite;

  const tint = TINTS[tintName];
  const canvas = document.createElement('canvas');
  canvas.width = RAY_W;
  canvas.height = RAY_H;
  const ctx = canvas.getContext('2d');

  const body = ctx.createLinearGradient(0, 0, 0, RAY_H);
  body.addColorStop(0, rgba(tint.high, 0));
  body.addColorStop(0.12, rgba(tint.high, 0.08));
  body.addColorStop(0.36, rgba(mixColor(tint.high, tint.mid, 0.45), 0.26));
  body.addColorStop(0.6, rgba(tint.mid, 0.54));
  body.addColorStop(0.8, rgba(mixColor(tint.mid, tint.low, 0.65), 0.82));
  body.addColorStop(0.915, rgba(tint.low, 1));
  body.addColorStop(1, rgba(tint.low, 0));
  ctx.fillStyle = body;
  ctx.fillRect(0, 0, RAY_W, RAY_H);

  const mask = ctx.createLinearGradient(0, 0, RAY_W, 0);
  mask.addColorStop(0, 'rgba(0, 0, 0, 0)');
  mask.addColorStop(0.18, 'rgba(0, 0, 0, 0.28)');
  mask.addColorStop(0.5, 'rgba(0, 0, 0, 1)');
  mask.addColorStop(0.82, 'rgba(0, 0, 0, 0.28)');
  mask.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, RAY_W, RAY_H);

  sprite = canvas;
  rayCache.set(tintName, sprite);
  return sprite;
}

function paintSkyWash() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  /* Deep aurora-lit night: teal and indigo lift the old cosmic black. */
  const base = ctx.createLinearGradient(0, 0, 0, 128);
  base.addColorStop(0, 'rgba(18, 34, 92, 0.1)');
  base.addColorStop(0.26, 'rgba(20, 56, 126, 0.46)');
  base.addColorStop(0.46, 'rgba(34, 98, 158, 0.56)');
  base.addColorStop(0.62, 'rgba(68, 108, 194, 0.42)');
  base.addColorStop(0.8, 'rgba(22, 38, 96, 0.18)');
  base.addColorStop(1, 'rgba(6, 12, 34, 0)');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 128, 128);

  ctx.globalCompositeOperation = 'screen';
  const glows = [
    { x: 0.5, y: 0.55, rx: 0.62, ry: 0.2, color: COLORS.cyan, stops: [[0, 0.34], [0.45, 0.16], [1, 0]] },
    { x: 0.76, y: 0.47, rx: 0.4, ry: 0.26, color: COLORS.violet, stops: [[0, 0.2], [0.5, 0.08], [1, 0]] },
    { x: 0.2, y: 0.5, rx: 0.38, ry: 0.22, color: COLORS.turquoise, stops: [[0, 0.18], [0.5, 0.07], [1, 0]] },
  ];

  for (const glow of glows) {
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (const [offset, alpha] of glow.stops) gradient.addColorStop(offset, rgba(glow.color, alpha));
    ctx.save();
    ctx.translate(glow.x * 128, glow.y * 128);
    ctx.scale(glow.rx * 128, glow.ry * 128);
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  return canvas;
}

/**
 * Milestone 4 — flowing northern lights.
 *
 * Each ribbon is a set of soft vertical ray sprites arranged along a drifting,
 * multi-harmonic wave. They are accumulated additively into a small offscreen
 * buffer (roughly a third of screen resolution) and then screened up onto the
 * main canvas, which naturally yields soft, atmospheric glow at very low cost.
 */
export function createAurora() {
  const skyWash = paintSkyWash();

  let width = 0;
  let height = 0;
  let unit = 1;
  let buffer = null;
  let bufferCtx = null;
  let bufferW = 0;
  let bufferH = 0;

  /* M12-A: the static sky wash is pre-filtered once per preset change. The
     dynamic ribbon buffer keeps per-operation filtering in draw() because its
     pixels are repainted every frame. */
  let skyWashBaked = skyWash;
  let skyWashTarget = null;
  let skyWashFilter = null;

  function ensureSkyWashBaked() {
    const filter = getBakeFilters().environment;
    if (filter === skyWashFilter) return;
    skyWashFilter = filter;
    if (!filter) {
      skyWashBaked = skyWash;
      return;
    }
    skyWashTarget = bakeCanvasFilterInto(skyWashTarget, skyWash, filter);
    skyWashBaked = skyWashTarget;
  }
  /* M11-B: derived visual settings; all values are neutral at 1. */
  const visual = { shimmer: 1, bloom: 1, density: 1 };

  function setVisualParams(params) {
    const nextShimmer = params.effects.shimmer;
    const nextBloom = params.effects.bloom;
    const nextDensity = params.environment.atmosphereDensity;
    const changed =
      nextShimmer !== visual.shimmer ||
      nextBloom !== visual.bloom ||
      nextDensity !== visual.density;
    visual.shimmer = nextShimmer;
    visual.bloom = nextBloom;
    visual.density = nextDensity;
    return changed;
  }

  function resize(nextWidth, nextHeight) {
    width = nextWidth;
    height = nextHeight;
    unit = clamp(Math.min(width, height) / 900, 0.6, 1.2);

    bufferW = Math.round(clamp(width * 0.36, 210, 640));
    bufferH = Math.max(120, Math.round((bufferW * height) / Math.max(1, width)));
    buffer = document.createElement('canvas');
    buffer.width = bufferW;
    buffer.height = bufferH;
    bufferCtx = buffer.getContext('2d');
  }

  /** Screen-space aurora glow that softly replaces the old cosmic backdrop tint. */
  function drawSky(ctx, alpha, reactive = null) {
    if (!buffer || alpha <= 0.001) return;
    const baking = isSceneBakeEnabled();
    if (baking) ensureSkyWashBaked();
    const rOn = Boolean(reactive && reactive.active);
    const lift = rOn
      ? 1 + 0.23 * reactive.intensity + 0.14 * reactive.bass + 0.07 * reactive.mid
      : 1;
    const glowLift = 1 + (visual.bloom - 1) * 0.65;
    ctx.save();
    if (baking) ctx.filter = 'none';
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = clamp(alpha * lift * glowLift * visual.density, 0, 1);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(baking ? skyWashBaked : skyWash, 0, 0, width, height);
    ctx.restore();
  }

  function paintRibbons(ctx, time, reactive = null) {
    const bw = bufferW;
    const bh = bufferH;
    const step = 1.14 / (STRIP_COUNT - 1);
    const rOn = Boolean(reactive && reactive.active);
    const rBass = rOn ? reactive.bass : 0;
    const rMid = rOn ? reactive.mid : 0;
    const rHigh = rOn ? reactive.high : 0;
    const rIntensity = rOn ? reactive.intensity : 0;
    const rPulse = rOn ? reactive.pulse : 0;
    /* Energy gently accelerates the wave phase and lifts brightness; phases
       stay continuous because the analysis values are already smoothed. */
    const flow = time + rBass * 0.27 + rMid * 0.16 + rPulse * 0.135;
    const swell = 1 + 0.15 * rBass + 0.08 * rPulse;
    const lift =
      (1 + 0.34 * rIntensity + 0.2 * rMid + 0.14 * rBass) *
      (1 + (visual.bloom - 1) * 0.65);
    const shimmer = visual.shimmer * (1 + 0.16 * rHigh);
    const shimmerAmp = visual.shimmer;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, bw, bh);
    ctx.globalCompositeOperation = 'lighter';

    for (let r = 0; r < RIBBONS.length; r += 1) {
      const spec = RIBBONS[r];
      const sprite = raySprite(spec.tint);
      const center =
        spec.cx + Math.sin(flow * spec.driftSpeed + spec.phase * 0.7) * spec.driftAmp;
      const breathe =
        (0.84 + 0.16 * Math.sin(time * spec.speed * 0.85 + spec.phase * 1.7)) *
        (1 + 0.185 * rBass + 0.09 * rPulse);
      const invSpan = 1 / spec.span;
      const stripW = step * bw * 2.5;

      for (let i = 0; i < STRIP_COUNT; i += 1) {
        const u = -0.07 + i * step;
        const dx = (u - center) * invSpan;
        const envelope = Math.exp(-dx * dx * 1.45);
        if (envelope < 0.015) continue;

        const phase = flow * spec.speed + spec.phase;
        const wave =
          Math.sin(u * spec.freq * TAU * 0.5 + phase) * 0.62 +
          Math.sin(u * spec.freq * 1.17 * TAU + phase * 0.63 + 1.7) * 0.26 +
          Math.sin(u * spec.freq * 2.9 * TAU - phase * 0.41 + 4.1) * 0.12;
        const fold =
          0.74 +
          0.17 * Math.sin(u * spec.freq * 0.8 * TAU + phase * 0.37 + spec.seed) +
          0.11 * Math.sin(u * spec.freq * 1.6 * TAU - phase * 0.22 + 2.3 + spec.seed * 0.6);

        const baseY =
          (spec.y + spec.slope * (u - 0.5) + spec.amp * wave * swell) * bh;
        const ribbonH = Math.max(8, spec.height * fold * bh * (1 + 0.07 * rMid + 0.058 * rBass));
        const top = baseY - ribbonH;
        const stripH = ribbonH * 1.14;

        const rays =
          0.56 +
          0.23 * shimmerAmp * Math.sin(u * spec.rays * TAU + time * spec.raySpeed + spec.seed) +
          0.16 * shimmerAmp * Math.sin(u * spec.rays * 2.37 * TAU - time * spec.raySpeed * 0.71 + spec.seed * 2.1) +
          0.05 * shimmerAmp * Math.sin(u * 31.3 + spec.seed * 4.7) +
          0.052 * rHigh * shimmerAmp * Math.sin(u * spec.rays * 3.3 * TAU + time * 1.9 + spec.seed * 1.9);
        const flicker =
          0.7 +
          0.3 * Math.sin(u * spec.rays * 0.34 * TAU + time * (0.19 + 0.05 * shimmer) + spec.seed * 1.3);
        const alpha =
          envelope * clamp(rays, 0.12, 1) * flicker * spec.alpha * breathe * lift;

        ctx.globalAlpha = clamp(alpha, 0, 1);
        ctx.drawImage(sprite, u * bw - stripW * 0.5, top, stripW, stripH);
      }
    }
  }

  function draw(ctx, time, alpha, driftX = 0, driftY = 0, reactive = null) {
    if (!buffer || alpha <= 0.001) return;

    paintRibbons(bufferCtx, time, reactive);
    const rOn = Boolean(reactive && reactive.active);
    const lift = rOn ? 1 + 0.23 * reactive.intensity + 0.115 * reactive.mid : 1;
    const glowLift = 1 + (visual.bloom - 1) * 0.65;

    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = clamp(alpha * lift * glowLift, 0, 1);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'low';

    /* A little overscan lets the whole sky lean gently with the pointer. */
    const drawW = width * 1.035;
    const drawH = height * 1.035;
    const maxX = (drawW - width) * 0.5;
    const maxY = (drawH - height) * 0.5;
    const x = (width - drawW) * 0.5 + clamp(driftX * 6 * unit + Math.sin(time * 0.04) * 3, -maxX, maxX);
    const y = (height - drawH) * 0.5 + clamp(driftY * 4 * unit, -maxY, maxY);
    ctx.drawImage(buffer, x, y, drawW, drawH);
    ctx.restore();
  }

  return { resize, setVisualParams, drawSky, draw };
}
