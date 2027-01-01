import { clamp, createRng, lerp } from '../core/random.js?v=9';
import { FORMATION } from './crystal-formation.js?v=15';
import { flowerLayoutFor } from './flower.js?v=18';
import { COLORS, rgba } from './palette.js?v=10';
import { dotSprite, flareSprite, glowSprite, starSprite } from './sprites.js?v=12';
import {
  bakeCanvasFilterInto,
  getBakeFilters,
  gradeRgba,
  isSceneBakeEnabled,
} from './sprite-bake.js?v=3';

const TAU = Math.PI * 2;
const START = FORMATION.settleAt + 0.35;

/*
 * Milestone 8 — grand bloom & magical lake transformation.
 *
 * Begins once the Milestone 7 formation has settled: luminous energy gathers
 * around the crystal flower, releases in a restrained pulse, and rolls outward
 * across the cracked crystalline ground. The ground becomes a still cosmic
 * lake that reflects the bloom, aurora and sky light, while the mountain
 * ranges, glowing shore blossoms, mist and fireflies settle around it.
 */
export const MAGICAL = Object.freeze({
  start: START,
  bloomPeak: START + 1.55,
  releaseAt: START + 1.95,
  lakeStart: START + 2.05,
  landscapeStart: START + 2.5,
  lakeEnd: START + 5.15,
  landscapeEnd: START + 5.75,
  settleAt: START + 6.35,
  /* Fixed story time shown by the reduced-motion finished still. */
  stillAt: START + 6.35 + 1.7,
});

/* Fixed animation time used for the reduced-motion finished still. */
const STILL_TIME = MAGICAL.stillAt;

/* Vertical compression of the water-plane ripples and reveal front. */
const WATER_SQUASH = 0.46;

const SPARK_TINTS = ['ice', 'ice', 'white', 'cyan', 'rose', 'amber', 'lavender', 'warm'];

function smoothstep(edge0, edge1, value) {
  const t = clamp((value - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function easeOutCubic(value) {
  return 1 - Math.pow(1 - clamp(value, 0, 1), 3);
}

function easeInOutCubic(value) {
  const x = clamp(value, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function releasePulse(t) {
  const since = t - MAGICAL.releaseAt;
  if (since < -0.24 || since > 2.6) return 0;
  if (since < 0) return smoothstep(-0.24, 0, since) * 0.55;
  return Math.exp(-since * 3.1);
}

function releaseAfterglow(since) {
  if (since < -0.04 || since > 3.4) return 0;
  return Math.exp(-Math.max(0, since) * 1.35) * smoothstep(-0.04, 0.07, since);
}

function pickTint(rng) {
  return SPARK_TINTS[Math.min(SPARK_TINTS.length - 1, Math.floor(rng() * SPARK_TINTS.length))];
}

function createSurface(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.round(w));
  canvas.height = Math.max(2, Math.round(h));
  return canvas;
}

/*
 * The flower's reflected light path widens toward the foreground. Painted as
 * nested copies scaled toward the centre line so the edges feather out like
 * real reflected light instead of forming a hard-edged cone.
 */
function trailShape(ctx, cx, radius, horizon, pathTop, pathBottom, k) {
  ctx.beginPath();
  ctx.moveTo(cx - radius * 0.44 * k, pathTop);
  ctx.quadraticCurveTo(
    cx - radius * 0.84 * k,
    horizon + radius * 0.86,
    cx - radius * 1.22 * k,
    pathBottom,
  );
  ctx.lineTo(cx + radius * 1.22 * k, pathBottom);
  ctx.quadraticCurveTo(
    cx + radius * 0.84 * k,
    horizon + radius * 0.86,
    cx + radius * 0.44 * k,
    pathTop,
  );
  ctx.closePath();
}

function paintLakeBase(width, height, lakeTop, regionH, scale, l, palette) {
  const canvas = createSurface(width * scale, regionH * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(scale, 0, 0, scale, 0, -lakeTop * scale);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const { cx, cy, radius, horizon, unit, areaFactor } = l;

  /* Deep water graded from a hazy far shore into ink-blue foreground. */
  const base = ctx.createLinearGradient(0, lakeTop, 0, height);
  base.addColorStop(0, 'rgba(9, 21, 50, 0)');
  base.addColorStop(0.07, 'rgba(9, 22, 52, 0.68)');
  base.addColorStop(0.15, 'rgba(8, 21, 54, 0.95)');
  base.addColorStop(0.32, 'rgba(6, 18, 50, 1)');
  base.addColorStop(0.66, 'rgba(4, 12, 36, 1)');
  base.addColorStop(1, 'rgba(2, 6, 20, 1)');
  ctx.fillStyle = base;
  ctx.fillRect(0, lakeTop, width, regionH);

  /* Broad cool pool of sky light across the water. */
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.translate(cx, lakeTop + regionH * 0.34);
  ctx.scale(width * 0.6, regionH * 0.7);
  const pool = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  pool.addColorStop(0, rgba([30, 68, 148], 0.34));
  pool.addColorStop(0.42, rgba([20, 48, 116], 0.2));
  pool.addColorStop(0.76, rgba([12, 28, 78], 0.07));
  pool.addColorStop(1, rgba([8, 20, 58], 0));
  ctx.fillStyle = pool;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, TAU);
  ctx.fill();
  ctx.restore();

  /* Reflected aurora curtains rising softly from the far shore. */
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < palette.pillars.length; i += 1) {
    const p = palette.pillars[i];
    const px = p.x * width;
    const py = horizon + p.top * radius;
    const hw = p.width * width;
    const hh = p.length * regionH;
    ctx.save();
    ctx.translate(px, py + hh * 0.5);
    ctx.rotate(p.tilt);
    ctx.scale(hw, hh * 0.5);
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    glow.addColorStop(0, rgba(COLORS[p.tint], p.alpha));
    glow.addColorStop(0.4, rgba(COLORS[p.tint], p.alpha * 0.46));
    glow.addColorStop(0.74, rgba(COLORS[p.tint], p.alpha * 0.14));
    glow.addColorStop(1, rgba(COLORS[p.tint], 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  /* Mirrored ranges: a soft indigo band just under the far waterline. */
  ctx.save();
  const rangeMirror = ctx.createLinearGradient(0, horizon, 0, horizon + radius * 0.56);
  rangeMirror.addColorStop(0, 'rgba(70, 94, 172, 0.22)');
  rangeMirror.addColorStop(0.14, 'rgba(50, 72, 146, 0.17)');
  rangeMirror.addColorStop(0.44, 'rgba(30, 46, 108, 0.085)');
  rangeMirror.addColorStop(1, 'rgba(18, 28, 72, 0)');
  ctx.fillStyle = rangeMirror;
  ctx.fillRect(0, horizon - radius * 0.01, width, radius * 0.58);
  ctx.restore();

  /* A veil of shore haze softens where the mountain feet meet the water. */
  ctx.save();
  const shoreHaze = ctx.createLinearGradient(0, horizon - radius * 0.06, 0, horizon + radius * 0.24);
  shoreHaze.addColorStop(0, 'rgba(98, 130, 202, 0)');
  shoreHaze.addColorStop(0.42, 'rgba(98, 130, 202, 0.15)');
  shoreHaze.addColorStop(1, 'rgba(98, 130, 202, 0)');
  ctx.fillStyle = shoreHaze;
  ctx.fillRect(0, horizon - radius * 0.06, width, radius * 0.3);
  ctx.restore();

  /* Dark mirrored band at the mountain feet anchors the far shore. */
  ctx.save();
  const shoreShade = ctx.createLinearGradient(0, horizon - radius * 0.1, 0, horizon + radius * 0.42);
  shoreShade.addColorStop(0, 'rgba(3, 8, 22, 0)');
  shoreShade.addColorStop(0.22, 'rgba(3, 8, 22, 0.32)');
  shoreShade.addColorStop(0.5, 'rgba(3, 8, 22, 0.16)');
  shoreShade.addColorStop(1, 'rgba(3, 8, 22, 0)');
  ctx.fillStyle = shoreShade;
  ctx.fillRect(0, horizon - radius * 0.1, width, radius * 0.52);
  ctx.restore();

  /* Luminous flower-light path leading from the shore into the water. */
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  const pathTop = horizon - radius * 0.02;
  const pathBottom = height + radius * 0.2;
  const trail = ctx.createLinearGradient(0, pathTop, 0, pathBottom);
  trail.addColorStop(0, rgba([255, 214, 234], 0));
  trail.addColorStop(0.045, rgba([255, 206, 232], 0.34));
  trail.addColorStop(0.15, rgba([255, 184, 222], 0.22));
  trail.addColorStop(0.36, rgba([172, 208, 255], 0.13));
  trail.addColorStop(0.64, rgba([112, 156, 250], 0.055));
  trail.addColorStop(1, rgba([90, 130, 240], 0));
  ctx.fillStyle = trail;
  const trailPasses = 20;
  for (let i = trailPasses; i >= 1; i -= 1) {
    trailShape(ctx, cx, radius, horizon, pathTop, pathBottom, (i / trailPasses) * 1.06);
    ctx.globalAlpha = 0.062;
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.restore();

  /* Soft shimmering pools of reflected colour along the bloom's mirror. */
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const blooms = [
    { dy: 0.16, w: 0.58, h: 0.16, color: [255, 188, 224], alpha: 0.17 },
    { dy: 0.46, w: 0.9, h: 0.22, color: [178, 210, 255], alpha: 0.115 },
    { dy: 0.84, w: 1.24, h: 0.24, color: [120, 160, 250], alpha: 0.075 },
    { dy: 1.24, w: 1.5, h: 0.22, color: [106, 130, 242], alpha: 0.05 },
    { x: 0.13, dy: 0.62, w: 0.3, h: 0.32, color: [76, 212, 220], alpha: 0.085 },
    { x: 0.2, dy: 0.98, w: 0.3, h: 0.28, color: [82, 132, 246], alpha: 0.065 },
    { x: 0.86, dy: 0.56, w: 0.32, h: 0.32, color: [156, 136, 250], alpha: 0.09 },
    { x: 0.79, dy: 0.96, w: 0.3, h: 0.28, color: [236, 156, 222], alpha: 0.055 },
  ];
  for (let i = 0; i < blooms.length; i += 1) {
    const b = blooms[i];
    ctx.save();
    ctx.translate(
      b.x !== undefined ? b.x * width : cx,
      horizon + radius * b.dy,
    );
    ctx.scale(radius * b.w, radius * b.h);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, rgba(b.color, b.alpha));
    g.addColorStop(0.48, rgba(b.color, b.alpha * 0.4));
    g.addColorStop(1, rgba(b.color, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  /*
   * Quiet shoreline glimmer where the water meets the far ranges. Broken into
   * drifting segments instead of one ruled line, so the horizon reads as
   * water catching light rather than a hard seam.
   */
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  const rimStep = 26;
  for (let sx = -rimStep; sx <= width + rimStep; sx += rimStep) {
    const uMid = (sx + rimStep * 0.5) / Math.max(1, width);
    const presence =
      0.5 +
      0.28 * Math.sin(uMid * 10.7 + 0.9) +
      0.22 * Math.sin(uMid * 27.3 + 2.4);
    const patch = smoothstep(0.12, 0.85, presence);
    if (patch <= 0.02) continue;
    const edgeFade = smoothstep(0, 0.14, uMid) * (1 - smoothstep(0.86, 1, uMid));
    const a = patch * edgeFade;
    if (a <= 0.015) continue;
    const x0 = sx;
    const x1 = sx + rimStep + 0.5;
    const yAt = (x) => {
      const u = x / Math.max(1, width);
      return (
        horizon +
        unit * 1.8 +
        Math.sin(u * 9.2 + 0.8) * 1.5 * unit +
        Math.sin(u * 23.1 + 2.7) * 0.6 * unit
      );
    };
    ctx.beginPath();
    ctx.moveTo(x0, yAt(x0));
    ctx.quadraticCurveTo((x0 + x1) * 0.5, yAt((x0 + x1) * 0.5) - 1.1 * unit * a, x1, yAt(x1));
    ctx.strokeStyle = rgba([176, 228, 255], 0.1 * a);
    ctx.lineWidth = 6.5 * unit;
    ctx.stroke();
    ctx.strokeStyle = rgba([228, 246, 255], 0.38 * a);
    ctx.lineWidth = 1.05 * unit;
    ctx.stroke();
  }
  ctx.restore();

  /* Static water grain: small arcs and glints that sit under the animation. */
  const rng = createRng(0x1a4e8f);
  const arcCount = clamp(Math.round(86 * areaFactor), 44, 108);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < arcCount; i += 1) {
    const depth = Math.pow(rng(), 1.45);
    const x = rng() * width;
    const y = horizon + (0.08 + depth * 0.88) * (height - horizon);
    const len = (width * (0.012 + rng() * 0.045)) * (0.55 + depth * 1.15);
    const roll = rng();
    const tint = roll < 0.4 ? COLORS.ice : roll < 0.68 ? COLORS.cyan : roll < 0.88 ? COLORS.lavender : COLORS.rose;
    ctx.strokeStyle = rgba(tint, (0.04 + rng() * 0.07) * (0.65 + depth * 0.7));
    ctx.lineWidth = (0.5 + rng() * 0.7) * unit;
    ctx.beginPath();
    ctx.moveTo(x - len, y);
    ctx.quadraticCurveTo(x, y - len * (0.12 + rng() * 0.12), x + len, y);
    ctx.stroke();
  }

  const glintCount = clamp(Math.round(72 * areaFactor), 34, 92);
  for (let i = 0; i < glintCount; i += 1) {
    const depth = Math.pow(rng(), 1.7);
    const x = rng() * width;
    const y = horizon + (0.05 + depth * 0.62) * (height - horizon);
    const size = (1.8 + rng() * 4.2) * unit * (0.7 + depth * 0.55);
    const tint = rng() < 0.46 ? 'ice' : rng() < 0.68 ? 'white' : rng() < 0.86 ? 'cyan' : 'lavender';
    ctx.globalAlpha = 0.16 + rng() * 0.34;
    ctx.drawImage(dotSprite(tint), x - size * 0.5, y - size * 0.5, size, size);
  }
  ctx.globalAlpha = 1;
  ctx.restore();

  /* Soft foreground vignette keeps the bottom edge from feeling flat. */
  const vignette = ctx.createLinearGradient(0, height - regionH * 0.3, 0, height);
  vignette.addColorStop(0, 'rgba(2, 5, 16, 0)');
  vignette.addColorStop(1, 'rgba(2, 5, 16, 0.38)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, height - regionH * 0.3, width, regionH * 0.3);

  return canvas;
}

export function createMagicalLake() {
  let width = 0;
  let height = 0;
  let dpr = 1;
  let quality = null;
  let areaFactor = 1;
  let unit = 1;

  let cx = 0;
  let cy = 0;
  let radius = 1;
  let horizon = 0;
  let lakeTop = 0;
  let regionH = 1;
  let lakeScale = 1;

  let lakeCanvas = null;
  /* M12-A: reusable pre-filtered lake base sheet. */
  let lakeBaked = null;
  let lakeBakedTarget = null;
  let lakeBakedFilter = null;
  let revealY = 0;
  let maxReveal = 1;

  let pillars = [];
  let sheenBands = [];
  let mirrorBands = [];
  let ripples = [];
  let glints = [];
  let gatherMotes = [];
  let burstSparks = [];
  let fireflies = [];
  let rings = [];
  /* M11-B: derived visual settings; bloom and shimmer are neutral at 1. */
  let visualBloom = 1;
  let visualShimmer = 1;

  function setVisualParams(params) {
    const nextBloom = params.effects.bloom;
    const nextShimmer = params.effects.shimmer;
    const changed = nextBloom !== visualBloom || nextShimmer !== visualShimmer;
    visualBloom = nextBloom;
    visualShimmer = nextShimmer;
    return changed;
  }

  function bloomLift() {
    return 1 + (visualBloom - 1) * 0.65;
  }

  function shimmerFlow(t) {
    return t * (1 + (visualShimmer - 1) * 0.5);
  }

  /* ------------------------------------------------------------------ */
  /*  Construction                                                       */
  /* ------------------------------------------------------------------ */

  function resize(nextWidth, nextHeight, nextDpr, nextQuality) {
    width = Math.max(1, Math.round(nextWidth));
    height = Math.max(1, Math.round(nextHeight));
    dpr = Math.max(1, nextDpr || 1);
    quality = nextQuality || null;
    areaFactor = quality?.areaFactor ?? 1;

    const layout = flowerLayoutFor(width, height);
    cx = layout.cx;
    cy = layout.cy;
    radius = Math.max(1, layout.radius);
    horizon = layout.horizon;
    unit = clamp(radius / 237.2, 0.64, 1.32);

    lakeTop = Math.max(0, Math.round(horizon - radius * 0.07));
    regionH = Math.max(2, height - lakeTop);
    lakeScale = Math.min(
      dpr,
      1.4,
      Math.sqrt(4_000_000 / Math.max(1, width * regionH)),
    );

    revealY = horizon + radius * 0.24;
    maxReveal =
      Math.hypot(width * 0.56, (height - revealY) / WATER_SQUASH) * 1.04;

    buildEffects();
    lakeBakedFilter = null;
    lakeBaked = null;
    lakeCanvas = paintLakeBase(width, height, lakeTop, regionH, lakeScale, {
      cx,
      cy,
      radius,
      horizon,
      unit,
      areaFactor,
    }, { pillars });
  }

  function buildEffects() {
    const rng = createRng(0x8a9e1e);

    pillars = [
      { x: 0.06, width: 0.09, top: 0.02, length: 0.58, tilt: -0.08, tint: 'turquoise', alpha: 0.13 },
      { x: 0.15, width: 0.095, top: 0.04, length: 0.7, tilt: -0.1, tint: 'cyan', alpha: 0.18 },
      { x: 0.29, width: 0.1, top: 0.08, length: 0.8, tilt: 0.05, tint: 'turquoise', alpha: 0.14 },
      { x: 0.42, width: 0.09, top: 0.03, length: 0.58, tilt: -0.04, tint: 'blue', alpha: 0.16 },
      { x: 0.61, width: 0.11, top: 0.04, length: 0.68, tilt: 0.06, tint: 'lavender', alpha: 0.18 },
      { x: 0.73, width: 0.095, top: 0.07, length: 0.76, tilt: -0.03, tint: 'turquoise', alpha: 0.14 },
      { x: 0.84, width: 0.09, top: 0.03, length: 0.64, tilt: 0.07, tint: 'violet', alpha: 0.17 },
      { x: 0.94, width: 0.08, top: 0.06, length: 0.52, tilt: -0.06, tint: 'cyan', alpha: 0.14 },
    ];

    sheenBands = [
      { x: 0.35, y: 0.2, w: 0.5, h: 0.075, tint: 'cyan', alpha: 0.115, speed: 0.11, phase: 0.3 },
      { x: 0.66, y: 0.43, w: 0.58, h: 0.085, tint: 'lavender', alpha: 0.095, speed: 0.09, phase: 2.1 },
      { x: 0.5, y: 0.67, w: 0.7, h: 0.095, tint: 'ice', alpha: 0.085, speed: 0.13, phase: 4.0 },
      { x: 0.42, y: 0.88, w: 0.62, h: 0.08, tint: 'rose', alpha: 0.07, speed: 0.1, phase: 5.2 },
    ];

    mirrorBands = [
      { y: 0.14, w: 1.22, h: 0.2, tint: 'rose', alpha: 0.095, speed: 0.72, phase: 0.4 },
      { y: 0.36, w: 1.62, h: 0.17, tint: 'warm', alpha: 0.07, speed: 0.58, phase: 2.3 },
      { y: 0.62, w: 1.9, h: 0.16, tint: 'ice', alpha: 0.062, speed: 0.5, phase: 4.1 },
    ];

    const rippleCount = clamp(Math.round(18 * areaFactor), 12, 24);
    const rippleTints = ['ice', 'ice', 'white', 'cyan', 'lavender'];
    ripples = [];
    for (let i = 0; i < rippleCount; i += 1) {
      const depth = Math.pow(rng(), 1.35);
      ripples.push({
        u: rng(),
        depth,
        half: (0.022 + rng() * 0.07) * (0.55 + depth * 0.95),
        bow: 0.1 + rng() * 0.16,
        phase: rng() * TAU,
        speed: 0.32 + rng() * 0.55,
        drift: 0.008 + rng() * 0.018,
        tint: rippleTints[Math.min(rippleTints.length - 1, Math.floor(rng() * rippleTints.length))],
        alpha: 0.2 + rng() * 0.26,
        width: 0.75 + rng() * 0.95,
      });
    }

    const glintCount = clamp(Math.round(11 * areaFactor), 7, 15);
    const glintTints = ['white', 'ice', 'rose', 'cyan', 'amber', 'lavender'];
    glints = [];
    for (let i = 0; i < glintCount; i += 1) {
      const depth = Math.pow(rng(), 1.3);
      glints.push({
        u: 0.06 + rng() * 0.88,
        depth,
        phase: rng() * TAU,
        speed: 0.45 + rng() * 0.7,
        drift: 0.016 + rng() * 0.03,
        size: (5 + rng() * 9) * unit * (0.72 + depth * 0.45),
        tint: glintTints[Math.floor(rng() * glintTints.length)],
        star: rng() < 0.36,
      });
    }

    const gatherCount = clamp(Math.round(30 * areaFactor), 16, 38);
    const gatherTints = ['ice', 'ice', 'white', 'cyan', 'rose', 'amber', 'lavender', 'warm'];
    gatherMotes = [];
    for (let i = 0; i < gatherCount; i += 1) {
      gatherMotes.push({
        angle: rng() * TAU,
        orbit: 1.18 + rng() * 1.5,
        speed: (rng() < 0.5 ? -1 : 1) * (0.28 + rng() * 0.55),
        phase: rng() * TAU,
        yScale: 0.68 + rng() * 0.42,
        bob: rng() * TAU,
        bobSpeed: 0.7 + rng() * 0.9,
        size: (6.4 + rng() * 9) * unit,
        alpha: 0.55 + rng() * 0.42,
        tint: gatherTints[Math.floor(rng() * gatherTints.length)],
        star: rng() < 0.2,
        front: rng() < 0.32,
      });
    }

    const sparkCount = clamp(Math.round(68 * areaFactor), 32, 82);
    burstSparks = [];
    for (let i = 0; i < sparkCount; i += 1) {
      const kindRoll = rng();
      burstSparks.push({
        angle: rng() * TAU,
        reach: radius * (0.82 + rng() * 2.25),
        spreadX: 1 + rng() * 0.18,
        fall: (rng() - 0.42) * radius * 0.58,
        curl: (rng() - 0.5) * 1.1,
        delay: rng() * 0.24,
        life: 1.55 + rng() * 1.85,
        size: (5.8 + rng() * 10.5) * unit,
        tint: pickTint(rng),
        kind: kindRoll < 0.68 ? 'dot' : kindRoll < 0.92 ? 'star' : 'flare',
        phase: rng() * TAU,
        spin: (rng() - 0.5) * 1.6,
        alpha: 0.68 + rng() * 0.3,
        front: rng() < 0.44,
      });
    }

    const fireflyCount = clamp(Math.round(28 * areaFactor), 15, 36);
    const fireflyTints = ['amber', 'warm', 'ice', 'rose', 'cyan', 'lavender', 'white'];
    fireflies = [];
    for (let i = 0; i < fireflyCount; i += 1) {
      fireflies.push({
        x: rng(),
        y: 0.34 + rng() * 0.6,
        rise: 0.003 + rng() * 0.007,
        sway: 0.01 + rng() * 0.026,
        swaySpeed: 0.15 + rng() * 0.35,
        phase: rng() * TAU,
        size: (4.5 + rng() * 7.5) * unit,
        alpha: 0.26 + rng() * 0.44,
        twinkleSpeed: 0.75 + rng() * 1.35,
        tint: fireflyTints[Math.floor(rng() * fireflyTints.length)],
        star: rng() < 0.26,
        front: rng() < 0.45,
      });
    }

    rings = [
      { delay: 0, dur: 1.3, from: 0.58, to: 2.72, squash: 0.84, alpha: 0.66, tint: 'ice', core: 'white' },
      { delay: 0.1, dur: 1.48, from: 0.5, to: 3.02, squash: 0.82, alpha: 0.42, tint: 'cyan', core: 'ice' },
      { delay: 0.24, dur: 1.64, from: 0.62, to: 3.24, squash: 0.58, alpha: 0.3, tint: 'rose', core: 'warm' },
    ];
  }

  /* ------------------------------------------------------------------ */
  /*  Timeline                                                           */
  /* ------------------------------------------------------------------ */

  let resolveKeyTime = NaN;
  let resolveKeyReduce = null;
  let resolveKeyPresence = NaN;
  let resolveState = null;

  function resolve(time, reduceMotion, presence = 1) {
    const raw = Math.max(0, time);
    const visualPresence = clamp(presence, 0, 1);
    if (
      resolveState &&
      raw === resolveKeyTime &&
      reduceMotion === resolveKeyReduce &&
      visualPresence === resolveKeyPresence
    ) {
      return resolveState;
    }
    const active = reduceMotion ? true : raw >= MAGICAL.start;
    const t = reduceMotion ? STILL_TIME : raw;

    const bloomGather = reduceMotion
      ? 1
      : smoothstep(MAGICAL.start, MAGICAL.bloomPeak, t);
    const releaseSince = t - MAGICAL.releaseAt;
    const release = reduceMotion ? 0 : releasePulse(t);
    const releaseBurst = reduceMotion ? 0 : releaseAfterglow(releaseSince);
    const lake = reduceMotion
      ? 1
      : smoothstep(MAGICAL.lakeStart, MAGICAL.lakeEnd, t);
    const landscape = reduceMotion
      ? 1
      : smoothstep(MAGICAL.landscapeStart, MAGICAL.landscapeEnd, t);
    const world = reduceMotion
      ? 1
      : smoothstep(MAGICAL.lakeStart, MAGICAL.landscapeEnd, t);
    const settle = reduceMotion
      ? 1
      : smoothstep(MAGICAL.settleAt - 0.9, MAGICAL.settleAt, t);

    const skyIn = reduceMotion
      ? 1
      : smoothstep(MAGICAL.lakeStart + 0.05, MAGICAL.lakeStart + 1.05, t);
    const auroraIn = reduceMotion
      ? 1
      : smoothstep(MAGICAL.lakeStart + 0.15, MAGICAL.lakeStart + 1.65, t);
    const ambientIn = reduceMotion
      ? 1
      : smoothstep(MAGICAL.lakeStart + 0.35, MAGICAL.landscapeEnd, t);
    const mountainsIn = reduceMotion
      ? 1
      : smoothstep(MAGICAL.landscapeStart, MAGICAL.landscapeEnd - 0.2, t);
    const mistIn = reduceMotion
      ? 1
      : smoothstep(MAGICAL.lakeStart + 0.8, MAGICAL.landscapeEnd, t);
    const meadowIn = reduceMotion
      ? 1
      : smoothstep(MAGICAL.lakeEnd - 1.0, MAGICAL.settleAt, t);
    const fieldBackIn = reduceMotion
      ? 1
      : smoothstep(MAGICAL.lakeEnd - 0.55, MAGICAL.settleAt - 0.05, t);
    const fieldFrontIn = reduceMotion
      ? 1
      : smoothstep(MAGICAL.lakeEnd - 0.25, MAGICAL.settleAt + 0.15, t);
    const airIn = reduceMotion
      ? 1
      : smoothstep(MAGICAL.lakeStart + 1.1, MAGICAL.settleAt, t);
    const fireflyAlpha = reduceMotion
      ? 1
      : smoothstep(MAGICAL.lakeStart + 0.3, MAGICAL.settleAt, t);

    let phase = 'idle';
    if (active) {
      if (reduceMotion) phase = 'still';
      else if (t < MAGICAL.releaseAt - 0.12) phase = 'grand-bloom';
      else if (t < MAGICAL.lakeStart + 0.5) phase = 'energy-release';
      else if (t < MAGICAL.settleAt) phase = 'lake-transformation';
      else phase = 'final';
    }

    const state = {
      active,
      phase,
      reduceMotion,
      presence: visualPresence,
      t,
      bloomGather,
      release,
      releaseSince,
      releaseBurst,
      lake,
      landscape,
      world,
      settle,
      skyIn,
      auroraIn,
      ambientIn,
      mountainsIn,
      mistIn,
      meadowIn,
      fieldBackIn,
      fieldFrontIn,
      airIn,
      fireflyAlpha,
    };

    resolveKeyTime = raw;
    resolveKeyReduce = reduceMotion;
    resolveKeyPresence = visualPresence;
    resolveState = state;
    return state;
  }

  function evaluate(time, reduceMotion = false, presence = 1) {
    const s = resolve(time, reduceMotion, presence);
    return {
      active: s.active,
      phase: s.phase,
      t: s.t,
      bloomGather: s.bloomGather,
      release: s.release,
      lake: s.lake,
      landscape: s.landscape,
      world: s.world,
      settle: s.settle,
      skyIn: s.skyIn,
      auroraIn: s.auroraIn,
      ambientIn: s.ambientIn,
      mountainsIn: s.mountainsIn,
      mistIn: s.mistIn,
      meadowIn: s.meadowIn,
      fieldBackIn: s.fieldBackIn,
      fieldFrontIn: s.fieldFrontIn,
      airIn: s.airIn,
    };
  }

  /* ------------------------------------------------------------------ */
  /*  Lake                                                               */
  /* ------------------------------------------------------------------ */

  function drawWaterMotion(ctx, t, s, px, py, reactive = null, bakeFilter = '') {
    if (!mirrorBands.length) return;
    /* M12-A: with baking enabled these glow blits use pre-filtered sprite
       variants; with baking disabled they keep per-operation filtering. */
    const rOn = Boolean(reactive && reactive.active);
    const rBass = rOn ? reactive.bass : 0;
    const rMid = rOn ? reactive.mid : 0;
    const rIntensity = rOn ? reactive.intensity : 0;
    const rPulse = rOn ? reactive.pulse : 0;
    const flow = shimmerFlow(t) + rBass * 0.3 + rPulse * 0.16;
    const reflection =
      (1 + 0.61 * rMid + 0.25 * rIntensity + 0.14 * rBass) * visualShimmer;
    const lift =
      (1 + 0.29 * rMid + 0.205 * rIntensity) * visualShimmer * bloomLift();

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    /* Broad moving bands of reflected aurora light. */
    for (let i = 0; i < sheenBands.length; i += 1) {
      const b = sheenBands[i];
      const breathe = 0.65 + 0.35 * Math.sin(flow * b.speed + b.phase);
      if (breathe <= 0.01) continue;
      const x =
        b.x * width +
        Math.sin(flow * b.speed * 0.7 + b.phase) * width * 0.055 +
        px * 12 * unit;
      const y =
        lakeTop +
        (0.16 + b.y * 0.76) * regionH +
        Math.cos(flow * b.speed * 0.9 + b.phase) * 4 * unit +
        py * 3 * unit;
      const bw = width * b.w * 2 * (1 + 0.048 * rBass);
      const bh = regionH * b.h * 2 * (1 + 0.068 * rMid);
      ctx.globalAlpha = clamp(
        (b.alpha * breathe * s.lake * s.presence * lift) / 0.68,
        0,
        1,
      );
      ctx.drawImage(glowSprite(b.tint, bakeFilter), x - bw * 0.5, y - bh * 0.5, bw, bh);
    }
    ctx.globalAlpha = 1;

    /* Soft travelling light across the flower's reflection. */
    for (let i = 0; i < mirrorBands.length; i += 1) {
      const b = mirrorBands[i];
      const pulse = 0.55 + 0.45 * Math.sin(flow * b.speed + b.phase);
      const alpha = b.alpha * pulse * s.lake * s.presence * reflection;
      if (alpha <= 0.004) continue;
      const bw = radius * b.w * (1 + 0.068 * rMid + 0.046 * rBass);
      const bh = radius * b.h * (1 + 0.092 * rMid);
      const x =
        cx +
        Math.sin(flow * b.speed * 0.62 + b.phase) * radius * 0.06 +
        px * radius * 0.018;
      const y =
        horizon +
        radius * (0.16 + b.y * 1.24) +
        Math.sin(flow * b.speed * 0.84 + b.phase * 1.7) * 2.4 * unit;
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.drawImage(glowSprite(b.tint, bakeFilter), x - bw * 0.5, y - bh * 0.5, bw, bh);
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  function lakeSheetFor(filter) {
    if (!filter) return lakeCanvas;
    if (lakeBakedFilter === filter && lakeBaked) return lakeBaked;
    lakeBakedTarget = bakeCanvasFilterInto(lakeBakedTarget, lakeCanvas, filter);
    lakeBaked = lakeBakedTarget;
    lakeBakedFilter = filter;
    return lakeBaked;
  }

  function drawLakeBack(ctx, s, px, py, reactive = null, bakeFilter = '') {
    if (!lakeCanvas || s.lake <= 0.0005) return;
    const t = s.t;
    const revealR = maxReveal * Math.pow(clamp(s.lake, 0, 1), 0.9);
    const rOn = Boolean(reactive && reactive.active);

    ctx.save();
    if (s.lake < 0.999) {
      ctx.beginPath();
      ctx.ellipse(cx, revealY, Math.max(1, revealR), Math.max(1, revealR * WATER_SQUASH), 0, 0, TAU);
      ctx.clip();
    }
    ctx.globalAlpha = clamp(
      (s.lake >= 0.999 ? 1 : Math.min(1, s.lake * 1.3 + 0.08)) *
        s.presence *
        (rOn ? 1 + 0.115 * reactive.mid + 0.09 * reactive.intensity : 1) *
        bloomLift(),
      0,
      1,
    );
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'low';
    ctx.drawImage(
      bakeFilter ? lakeSheetFor(bakeFilter) : lakeCanvas,
      0,
      lakeTop,
      width,
      regionH,
    );
    drawWaterMotion(ctx, t, s, px, py, reactive, bakeFilter);
    ctx.restore();

    if (s.lake > 0.0005 && s.lake < 0.999) {
      drawLakeFrontRing(ctx, s, revealR, bakeFilter);
    }
  }

  function drawLakeFrontRing(ctx, s, revealR, bakeFilter = '') {
    const fade = Math.sin(Math.PI * clamp(s.lake, 0, 1)) * s.presence;
    if (fade <= 0.004) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, lakeTop, width, height - lakeTop);
    ctx.clip();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    const ringPasses = [
      { r: revealR, rx: 1, alpha: 1, tint: COLORS.cyan, width: 11 * unit, a: 0.16 },
      { r: revealR, rx: 1, alpha: 1, tint: COLORS.ice, width: 2.4 * unit, a: 0.46 },
      { r: revealR, rx: 1, alpha: 1, tint: COLORS.white, width: 0.9 * unit, a: 0.72 },
      { r: revealR * 0.9, rx: 1, alpha: 0.42, tint: COLORS.rose, width: 1.1 * unit, a: 0.5 },
    ];
    for (let i = 0; i < ringPasses.length; i += 1) {
      const p = ringPasses[i];
      const ry = Math.max(1, p.r * WATER_SQUASH);
      ctx.strokeStyle = gradeRgba(bakeFilter, p.tint, p.a * fade * p.alpha);
      ctx.lineWidth = p.width;
      ctx.beginPath();
      ctx.ellipse(cx, revealY, Math.max(1, p.r), ry, 0, 0, TAU);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawLakeOverlay(ctx, s, px, py, reactive = null, bakeFilter = '') {
    const t = s.t;
    const top = horizon + radius * 0.11;
    const bottom = height;
    if (bottom - top < 4) return;
    const rOn = Boolean(reactive && reactive.active);
    const rBass = rOn ? reactive.bass : 0;
    const rHigh = rOn ? reactive.high : 0;
    const rSparkle = rOn ? reactive.sparkle : 0;
    const rIntensity = rOn ? reactive.intensity : 0;
    const rPulse = rOn ? reactive.pulse : 0;
    const rLowDetail = Boolean(rOn && reactive.lowDetail);
    const flow = shimmerFlow(t) + rBass * 0.34 + rPulse * 0.18;
    const rippleLift =
      (1 + 0.76 * rBass + 0.27 * rIntensity + 0.18 * rPulse) * visualShimmer;
    const rippleBow = 1 + 0.34 * rBass + 0.18 * rPulse;
    const glintLift =
      (1 + 0.45 * rHigh + 0.33 * rIntensity + 0.28 * rSparkle) * visualShimmer;
    const glintTwinkleLift =
      (1 + 0.56 * rHigh + 0.5 * rSparkle) * visualShimmer;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, top, width, bottom - top);
    ctx.clip();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    /* Gentle ripple crests catching light as they drift across the surface. */
    for (let i = 0; i < ripples.length; i += 1) {
      const r = ripples[i];
      const wave = 0.5 + 0.5 * Math.sin(flow * r.speed + r.phase);
      const alpha =
        r.alpha * Math.pow(wave, 2.4) * s.lake * s.presence * rippleLift;
      if (alpha <= 0.006) continue;
      const depth = r.depth;
      const x =
        r.u * width +
        Math.sin(flow * r.speed * 0.42 + r.phase * 1.7) * width * 0.028 * (1 + 0.135 * rBass) +
        px * 14 * unit * (0.3 + depth * 0.9);
      const y =
        horizon +
        (0.07 + Math.pow(depth, 0.92) * 0.89) * (height - horizon) +
        Math.cos(flow * r.speed * 0.63 + r.phase) * 2.2 * unit +
        py * 4 * unit * depth;
      const half = Math.max(10 * unit, r.half * width * (0.62 + depth * 0.72));
      const bow = half * r.bow * (0.75 + 0.25 * wave) * rippleBow;
      const w = r.width * unit * (0.7 + depth * 0.65) * (1 + 0.16 * rBass + 0.09 * rHigh);

      ctx.strokeStyle = gradeRgba(
        bakeFilter,
        COLORS[r.tint],
        Math.min(0.75, alpha * 0.27),
      );
      ctx.lineWidth = w * 4.2;
      ctx.beginPath();
      ctx.moveTo(x - half, y);
      ctx.quadraticCurveTo(x, y - bow, x + half, y);
      ctx.stroke();

      ctx.strokeStyle = gradeRgba(
        bakeFilter,
        r.tint === 'white' ? COLORS.white : COLORS[r.tint],
        Math.min(1, alpha * 0.84),
      );
      ctx.lineWidth = w;
      ctx.stroke();
    }

    /* Tiny star glints riding the ripple crests. Low quality samples every
       other glint to keep the overlay cheap. */
    const glintStep = rOn && rLowDetail ? 2 : 1;
    for (let i = 0; i < glints.length; i += glintStep) {
      const g = glints[i];
      const baseTwinkle = Math.pow(0.5 + 0.5 * Math.sin(flow * g.speed + g.phase), 3);
      const twinkle = Math.min(1, baseTwinkle * glintTwinkleLift);
      const alpha =
        g.alpha * (0.2 + 0.8 * twinkle) * s.lake * s.presence * glintLift;
      if (alpha <= 0.008) continue;
      const x =
        g.u * width +
        Math.sin(flow * g.speed * 0.37 + g.phase * 1.4) * width * 0.018 +
        px * 12 * unit * g.depth;
      const y =
        horizon +
        (0.07 + Math.pow(g.depth, 1.05) * 0.86) * (height - horizon) +
        Math.cos(flow * g.speed * 0.71 + g.phase) * 2 * unit;
      const size =
        g.size *
        (0.62 + 0.5 * twinkle) *
        (1 + 0.23 * rSparkle + 0.11 * rHigh + 0.058 * rPulse);
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.drawImage(
        g.star ? starSprite(g.tint, bakeFilter) : dotSprite(g.tint, bakeFilter),
        x - size * 0.5,
        y - size * 0.5,
        size,
        size,
      );
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  /* ------------------------------------------------------------------ */
  /*  Grand bloom and energy release                                     */
  /* ------------------------------------------------------------------ */

  function drawBloomBack(ctx, s, px, py, bakeFilter = '') {
    if (s.reduceMotion || s.presence <= 0.002) return;
    const t = s.t;
    const gather = s.bloomGather;
    const since = s.releaseSince;
    /* Every gather/release/afterglow transient has ended by this point. */
    if (since > 4.3) return;
    const glowLift = bloomLift();
    const auraAlpha =
      (since < 0
        ? gather * 0.92
        : clamp(s.release * 0.74 + s.releaseBurst * 0.24, 0, 1)) *
      s.presence *
      glowLift;

    if (auraAlpha > 0.004) {
      ctx.save();
      ctx.globalCompositeOperation = 'screen';

      const auraR = radius * (1.72 + 0.34 * gather + 0.56 * s.release);
      const aura = ctx.createRadialGradient(cx, cy, radius * 0.14, cx, cy, auraR);
      aura.addColorStop(0, rgba([255, 226, 240], 0.075 * auraAlpha));
      aura.addColorStop(0.2, rgba([255, 172, 218], 0.11 * auraAlpha));
      aura.addColorStop(0.42, rgba([176, 192, 255], 0.25 * auraAlpha));
      aura.addColorStop(0.68, rgba([138, 134, 246], 0.175 * auraAlpha));
      aura.addColorStop(1, rgba([110, 120, 240], 0));
      /* Gradient fills stay GPU-filtered (one op each) for exact Skia
         premultiplied-alpha semantics; everything else in the layer uses
         pre-graded sprites/colours. */
      if (bakeFilter) ctx.filter = bakeFilter;
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(cx, cy, auraR, 0, TAU);
      ctx.fill();
      if (bakeFilter) ctx.filter = 'none';

      /* The released energy washes over the heart in a soft rose-white bloom. */
      if (since >= 0) {
        const bloomR = radius * (1.2 + 0.7 * s.release + 0.16 * s.releaseBurst);
        const bloomA =
          clamp(s.release * 0.24 + s.releaseBurst * 0.09, 0, 0.3) *
          smoothstep(0, 0.08, since) *
          s.presence *
          glowLift;
        if (bloomA > 0.004) {
          const coreBloom = ctx.createRadialGradient(cx, cy, 0, cx, cy, bloomR);
          coreBloom.addColorStop(0, rgba([255, 226, 210], bloomA));
          coreBloom.addColorStop(0.24, rgba([255, 178, 212], bloomA * 0.56));
          coreBloom.addColorStop(0.56, rgba([172, 202, 255], bloomA * 0.48));
          coreBloom.addColorStop(0.8, rgba([140, 160, 248], bloomA * 0.18));
          coreBloom.addColorStop(1, rgba([132, 150, 246], 0));
          if (bakeFilter) ctx.filter = bakeFilter;
          ctx.fillStyle = coreBloom;
          ctx.beginPath();
          ctx.arc(cx, cy, bloomR, 0, TAU);
          ctx.fill();
          if (bakeFilter) ctx.filter = 'none';
        }
      }

      const flareSize = radius * (3.2 + 0.5 * gather + 1.5 * s.release);
      const flareAlpha = clamp(auraAlpha * (0.44 + 0.46 * s.release), 0, 1);
      ctx.globalCompositeOperation = 'lighter';
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(0.18 + t * 0.05);
      ctx.globalAlpha = flareAlpha;
      ctx.drawImage(
        flareSprite('ice', bakeFilter),
        -flareSize * 0.5,
        -flareSize * 0.5,
        flareSize,
        flareSize,
      );
      ctx.rotate(-0.5 + Math.sin(t * 0.4) * 0.04);
      const warmSize = flareSize * 0.78;
      ctx.globalAlpha = flareAlpha * 0.78;
      ctx.drawImage(
        flareSprite('warm', bakeFilter),
        -warmSize * 0.5,
        -warmSize * 0.5,
        warmSize,
        warmSize,
      );
      ctx.restore();
      ctx.restore();
    }

    /* A thin ring of light contracts around the bloom as energy gathers. */
    if (since < 0 && gather > 0.04) {
      const chargeR = radius * lerp(2.5, 1.3, easeInOutCubic(gather));
      const chargeFade =
        smoothstep(0.04, 0.32, gather) * (0.5 + 0.5 * gather) * s.presence;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.translate(cx, cy);
      ctx.scale(1, 0.86);
      ctx.strokeStyle = gradeRgba(bakeFilter, [255, 186, 224], 0.3 * chargeFade);
      ctx.lineWidth = 11 * unit;
      ctx.beginPath();
      ctx.arc(0, 0, chargeR, 0, TAU);
      ctx.stroke();
      ctx.strokeStyle = gradeRgba(bakeFilter, [232, 245, 255], 0.72 * chargeFade);
      ctx.lineWidth = 1.6 * unit;
      ctx.beginPath();
      ctx.arc(0, 0, chargeR, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    drawGatherMotes(ctx, s, px, py, false, bakeFilter);
    drawReleaseRings(ctx, s, bakeFilter);
    drawBurstSparks(ctx, s, px, py, false, bakeFilter);
  }

  function drawBloomFront(ctx, s, px, py, bakeFilter = '') {
    if (s.reduceMotion || s.presence <= 0.002) return;
    if (s.releaseSince > 4.3) return;
    drawGatherMotes(ctx, s, px, py, true, bakeFilter);
    drawBurstSparks(ctx, s, px, py, true, bakeFilter);
  }

  function drawGatherMotes(ctx, s, px, py, front, bakeFilter = '') {
    if (s.presence <= 0.002) return;
    const gather = s.bloomGather;
    if (gather <= 0.002) return;
    const since = s.releaseSince;
    if (since > 4.3) return;
    const fade =
      (since < 0 ? smoothstep(0.02, 0.32, gather) : Math.exp(-since * 4.2)) *
      s.presence *
      bloomLift();
    if (fade <= 0.006) return;
    const t = s.t;
    const inward = 1 - 0.35 * easeInOutCubic(gather);
    const spin = 0.55 + 0.55 * (1 - gather);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < gatherMotes.length; i += 1) {
      const m = gatherMotes[i];
      if (m.front !== front) continue;
      const angle = m.angle + t * m.speed * spin + gather * 0.35;
      const orbit =
        radius * (m.orbit * inward + 0.05 * Math.sin(t * 0.7 + m.bob));
      const x =
        cx + Math.cos(angle) * orbit * 1.12 + px * radius * 0.012;
      const y =
        cy +
        Math.sin(angle) * orbit * m.yScale +
        Math.sin(t * m.bobSpeed + m.bob) * radius * 0.03 +
        py * radius * 0.01;
      const twinkle = 0.45 + 0.55 * Math.pow(0.5 + 0.5 * Math.sin(t * 1.7 + m.phase), 2);
      const alpha = m.alpha * fade * twinkle * (front ? 0.86 : 1);
      if (alpha <= 0.008) continue;
      const size = m.size * (0.76 + 0.42 * gather) * (0.8 + 0.35 * twinkle);
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.drawImage(
        m.star ? starSprite(m.tint, bakeFilter) : dotSprite(m.tint, bakeFilter),
        x - size * 0.5,
        y - size * 0.5,
        size,
        size,
      );
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  function drawReleaseRings(ctx, s, bakeFilter = '') {
    const since = s.releaseSince;
    if (since < 0 || since > 2.05 || s.presence <= 0.002) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < rings.length; i += 1) {
      const ring = rings[i];
      const local = (since - ring.delay) / ring.dur;
      if (local <= 0 || local >= 1) continue;
      const e = easeOutCubic(local);
      const r = radius * lerp(ring.from, ring.to, e);
      const fade = Math.pow(1 - local, 1.6) * ring.alpha * s.presence * bloomLift();
      const ry = r * ring.squash;
      ctx.save();
      ctx.translate(cx, cy + radius * 0.03);
      ctx.strokeStyle = gradeRgba(bakeFilter, COLORS[ring.tint], fade * 0.26);
      ctx.lineWidth = (12 * (1 - local) + 2) * unit;
      ctx.beginPath();
      ctx.ellipse(0, 0, r, ry, 0, 0, TAU);
      ctx.stroke();
      ctx.strokeStyle = gradeRgba(bakeFilter, COLORS[ring.core], fade * 0.9);
      ctx.lineWidth = (2.6 * (1 - local) + 0.7) * unit;
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  function drawBurstSparks(ctx, s, px, py, front, bakeFilter = '') {
    const since = s.releaseSince;
    if (since < 0 || since > 4.2 || s.presence <= 0.002) return;
    const t = s.t;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < burstSparks.length; i += 1) {
      const p = burstSparks[i];
      if (p.front !== front) continue;
      const local = (since - p.delay) / p.life;
      if (local <= 0 || local >= 1) continue;
      const e = 1 - Math.pow(1 - local, 2.6);
      const distance = p.reach * e;
      const angle = p.angle + p.curl * local * (1 - local);
      const wobble = Math.sin(local * 9 + p.phase) * radius * 0.022 * local;
      const x =
        cx +
        Math.cos(angle) * distance * p.spreadX +
        wobble +
        px * 8 * unit;
      const y =
        cy +
        Math.sin(angle) * distance * 0.74 +
        p.fall * local * local +
        Math.cos(local * 7 + p.phase) * radius * 0.018 * local +
        py * 5 * unit;
      const fade = Math.pow(1 - local, 1.4) * smoothstep(0, 0.06, local);
      const twinkle = 0.68 + 0.32 * Math.sin(t * 6.5 + p.phase);
      const alpha = clamp(fade * p.alpha * twinkle * s.presence * bloomLift(), 0, 1);
      if (alpha <= 0.012) continue;
      const size = p.size * (0.74 + 0.38 * (1 - local));
      ctx.globalAlpha = alpha;
      if (p.kind === 'dot') {
        ctx.drawImage(dotSprite(p.tint, bakeFilter), x - size * 0.5, y - size * 0.5, size, size);
      } else if (p.kind === 'star') {
        ctx.drawImage(starSprite(p.tint, bakeFilter), x - size * 0.5, y - size * 0.5, size, size);
      } else {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(p.phase + p.spin * local);
        ctx.globalAlpha = alpha * 0.72;
        const fs = size * 1.25;
        ctx.drawImage(flareSprite(p.tint, bakeFilter), -fs * 0.5, -fs * 0.5, fs, fs);
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  function drawFireflies(ctx, s, px, py, front, bakeFilter = '') {
    const baseAlpha = s.fireflyAlpha * s.presence;
    if (baseAlpha <= 0.004) return;
    const t = s.t;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < fireflies.length; i += 1) {
      const f = fireflies[i];
      if (f.front !== front) continue;
      const ny = f.y - t * f.rise;
      const wrapped = ((ny % 1) + 1) % 1;
      const yNorm = 0.28 + wrapped * 0.78;
      const edge = Math.min(1, ((ny % 1) + 1) % 1 * 10, (1 - (((ny % 1) + 1) % 1)) * 10);
      if (edge <= 0.01) continue;
      const twinkle = 0.24 + 0.76 * Math.pow(0.5 + 0.5 * Math.sin(t * f.twinkleSpeed + f.phase), 2.2);
      const alpha = f.alpha * twinkle * baseAlpha * edge;
      if (alpha <= 0.012) continue;
      const x =
        (f.x + Math.sin(t * f.swaySpeed + f.phase) * f.sway) * width +
        px * 10 * unit * (f.front ? 1 : 0.45);
      const y =
        yNorm * height +
        Math.sin(t * f.swaySpeed * 0.8 + f.phase * 1.3) * height * 0.006 +
        py * 6 * unit * (f.front ? 1 : 0.45);
      const size = f.size * (0.72 + 0.36 * twinkle);
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.drawImage(
        f.star ? starSprite(f.tint, bakeFilter) : dotSprite(f.tint, bakeFilter),
        x - size * 0.5,
        y - size * 0.5,
        size,
        size,
      );
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  /* ------------------------------------------------------------------ */
  /*  Public layers                                                      */
  /* ------------------------------------------------------------------ */

  function drawBack(
    ctx,
    time,
    px = 0,
    py = 0,
    cursor = null,
    reduceMotion = false,
    presence = 1,
    reactive = null,
  ) {
    const s = resolve(time, reduceMotion, presence);
    if (!s.active || s.presence <= 0.002) return;
    const bakeFilter = isSceneBakeEnabled() ? getBakeFilters().environment : '';
    if (bakeFilter) ctx.filter = 'none';
    drawLakeBack(ctx, s, px, py, reactive, bakeFilter);
    drawBloomBack(ctx, s, px, py, bakeFilter);
  }

  function drawFront(
    ctx,
    time,
    px = 0,
    py = 0,
    cursor = null,
    reduceMotion = false,
    presence = 1,
    reactive = null,
  ) {
    const s = resolve(time, reduceMotion, presence);
    if (!s.active || s.presence <= 0.002) return;
    const bakeFilter = isSceneBakeEnabled() ? getBakeFilters().environment : '';
    if (bakeFilter) ctx.filter = 'none';
    if (s.lake > 0.0005) drawLakeOverlay(ctx, s, px, py, reactive, bakeFilter);
    drawBloomFront(ctx, s, px, py, bakeFilter);
    drawFireflies(ctx, s, px, py, false, bakeFilter);
    drawFireflies(ctx, s, px, py, true, bakeFilter);
  }

  return {
    resize,
    setVisualParams,
    evaluate,
    drawBack,
    drawFront,
  };
}
