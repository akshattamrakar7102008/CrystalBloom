import { rgba, warmRgb } from './palette.js?v=10';
import { clamp, createRng } from '../core/random.js?v=9';
import {
  bakeCanvasFilter,
  bakeCanvasFilterInto,
  getBakeFilters,
  gradeRgba,
  isSceneBakeEnabled,
} from './sprite-bake.js?v=3';

const TAU = Math.PI * 2;

const WHITE = [255, 255, 255];
const PINK = [255, 152, 198];
const ROSE = [255, 112, 178];
const PEACH = [255, 224, 236];
const ICE = [214, 240, 255];
const FLARE_CORE = [255, 246, 230];

const REFLECTION_SQUASH = 0.45;
const HALF_EXTENT = 1.11;
const HORIZON_OFFSET = 1.06;
/* The approved bloom, composed at ~85% so the sky around it can breathe. */
const SIZE_SCALE = 0.85;

/*
 * Five overlapping whorls, drawn back to front. Every petal is rooted at the
 * heart of the flower, so neighbouring petals interleave heavily and the
 * silhouette reads as one continuous crystal bloom rather than a ring of
 * separate glass wedges.
 */
const RINGS = [
  {
    name: 'guard',
    count: 8,
    offset: 0,
    length: 1.0,
    width: 0.36,
    opacity: 0.78,
    sway: 0.011,
    phase: 0.0,
    palette: {
      light: [68, 128, 244],
      dark: [26, 56, 158],
      edge: [204, 234, 255],
      base: [255, 180, 222],
    },
  },
  {
    name: 'outer',
    count: 8,
    offset: TAU / 16,
    length: 0.885,
    width: 0.37,
    opacity: 0.82,
    sway: 0.012,
    phase: 0.65,
    palette: {
      light: [100, 166, 255],
      dark: [36, 84, 212],
      edge: [222, 243, 255],
      base: [255, 188, 225],
    },
  },
  {
    name: 'mid',
    count: 8,
    offset: 0,
    length: 0.76,
    width: 0.38,
    opacity: 0.84,
    sway: 0.013,
    phase: 1.3,
    palette: {
      light: [128, 194, 255],
      dark: [48, 112, 234],
      edge: [230, 246, 255],
      base: [255, 198, 228],
    },
  },
  {
    name: 'inner',
    count: 8,
    offset: TAU / 16,
    length: 0.635,
    width: 0.39,
    opacity: 0.84,
    sway: 0.014,
    phase: 1.95,
    palette: {
      light: [152, 212, 255],
      dark: [64, 138, 238],
      edge: [236, 249, 255],
      base: [255, 208, 232],
    },
  },
  {
    name: 'heart',
    count: 8,
    offset: 0,
    length: 0.505,
    width: 0.42,
    opacity: 0.86,
    sway: 0.015,
    phase: 2.6,
    palette: {
      light: [170, 220, 255],
      dark: [78, 150, 242],
      edge: [244, 251, 255],
      base: [255, 216, 236],
    },
  },
];

function surface(width, height = width) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

function mix(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

function smoothstep(edge0, edge1, value) {
  const t = Math.min(1, Math.max(0, (value - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function easeOutCubic(value) {
  const x = Math.min(1, Math.max(0, value));
  return 1 - Math.pow(1 - x, 3);
}

function drawSparkle(ctx, x, y, radius, alpha) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = rgba(WHITE, alpha);
  ctx.beginPath();
  ctx.moveTo(0, -radius);
  ctx.quadraticCurveTo(radius * 0.12, -radius * 0.12, radius, 0);
  ctx.quadraticCurveTo(radius * 0.12, radius * 0.12, 0, radius);
  ctx.quadraticCurveTo(-radius * 0.12, radius * 0.12, -radius, 0);
  ctx.quadraticCurveTo(-radius * 0.12, -radius * 0.12, 0, -radius);
  ctx.fill();
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/*  Petal painting                                                    */
/* ------------------------------------------------------------------ */

function outlinePath(ctx, W, L) {
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-0.44 * W, -0.08 * L, -0.96 * W, -0.30 * L, -W, -0.56 * L);
  ctx.bezierCurveTo(-1.03 * W, -0.78 * L, -0.72 * W, -0.91 * L, -0.30 * W, -0.965 * L);
  ctx.bezierCurveTo(-0.13 * W, -0.988 * L, -0.06 * W, -L, 0, -L);
  ctx.bezierCurveTo(0.06 * W, -L, 0.13 * W, -0.988 * L, 0.30 * W, -0.965 * L);
  ctx.bezierCurveTo(0.72 * W, -0.91 * L, 1.03 * W, -0.78 * L, W, -0.56 * L);
  ctx.bezierCurveTo(0.96 * W, -0.30 * L, 0.44 * W, -0.08 * L, 0, 0);
  ctx.closePath();
}

function centralFacetPath(ctx, W, L) {
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-0.06 * W, -0.12 * L, -0.32 * W, -0.31 * L, -0.50 * W, -0.56 * L);
  ctx.bezierCurveTo(-0.46 * W, -0.76 * L, -0.26 * W, -0.90 * L, 0, -0.975 * L);
  ctx.bezierCurveTo(0.26 * W, -0.90 * L, 0.46 * W, -0.76 * L, 0.50 * W, -0.56 * L);
  ctx.bezierCurveTo(0.32 * W, -0.31 * L, 0.06 * W, -0.12 * L, 0, 0);
  ctx.closePath();
}

function leftWingPath(ctx, W, L) {
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-0.44 * W, -0.08 * L, -0.96 * W, -0.30 * L, -W, -0.56 * L);
  ctx.bezierCurveTo(-1.03 * W, -0.78 * L, -0.72 * W, -0.91 * L, -0.30 * W, -0.965 * L);
  ctx.bezierCurveTo(-0.13 * W, -0.988 * L, -0.06 * W, -L, 0, -L);
  ctx.bezierCurveTo(-0.26 * W, -0.90 * L, -0.46 * W, -0.76 * L, -0.50 * W, -0.56 * L);
  ctx.bezierCurveTo(-0.32 * W, -0.31 * L, -0.06 * W, -0.12 * L, 0, 0);
  ctx.closePath();
}

function rightWingPath(ctx, W, L) {
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(0.44 * W, -0.08 * L, 0.96 * W, -0.30 * L, W, -0.56 * L);
  ctx.bezierCurveTo(1.03 * W, -0.78 * L, 0.72 * W, -0.91 * L, 0.30 * W, -0.965 * L);
  ctx.bezierCurveTo(0.13 * W, -0.988 * L, 0.06 * W, -L, 0, -L);
  ctx.bezierCurveTo(0.26 * W, -0.90 * L, 0.46 * W, -0.76 * L, 0.50 * W, -0.56 * L);
  ctx.bezierCurveTo(0.32 * W, -0.31 * L, 0.06 * W, -0.12 * L, 0, 0);
  ctx.closePath();
}

/**
 * Paints one broad, rounded, translucent glass petal at the requested pixel
 * length. The base sits at (canvasW / 2, canvasH - pad) and the tip points up.
 */
function paintPetalSprite(lengthPx, spec, renderDpr, seed) {
  const L = Math.max(32, lengthPx);
  const W = L * spec.width;
  const pad = L * 0.14;
  const canvasW = Math.ceil((W + pad) * 2);
  const canvasH = Math.ceil(L + pad * 2);
  const canvas = surface(canvasW, canvasH);
  const ctx = canvas.getContext('2d');
  const baseX = canvasW / 2;
  const baseY = canvasH - pad;
  const { light, dark, edge, base } = spec.palette;
  const rng = createRng(seed);

  ctx.translate(baseX, baseY);

  /* Soft icy aura behind the glass. */
  ctx.save();
  ctx.shadowColor = rgba(light, 0.34);
  ctx.shadowBlur = L * 0.055;
  ctx.fillStyle = rgba(light, 0.06);
  outlinePath(ctx, W, L);
  ctx.fill();
  ctx.restore();

  /* Translucent glass body: cooler and clearer so overlapping petals keep depth. */
  const body = ctx.createLinearGradient(0, 0, 0, -L);
  body.addColorStop(0, rgba(mix(light, base, 0.32), 0.88 * spec.opacity));
  body.addColorStop(0.18, rgba(mix(light, dark, 0.28), 0.8 * spec.opacity));
  body.addColorStop(0.5, rgba(mix(light, dark, 0.58), 0.6 * spec.opacity));
  body.addColorStop(0.82, rgba(mix(light, dark, 0.42), 0.52 * spec.opacity));
  body.addColorStop(1, rgba(mix(light, WHITE, 0.16), 0.56 * spec.opacity));
  outlinePath(ctx, W, L);
  ctx.fillStyle = body;
  ctx.fill();

  /* Internal crystal facets, all clipped to the single petal silhouette. */
  ctx.save();
  outlinePath(ctx, W, L);
  ctx.clip();

  const sheen = ctx.createLinearGradient(-W * 1.05, -L * 0.98, W * 0.95, -L * 0.1);
  sheen.addColorStop(0, rgba(WHITE, 0.2));
  sheen.addColorStop(0.28, rgba(light, 0.14));
  sheen.addColorStop(0.52, rgba(WHITE, 0.025));
  sheen.addColorStop(0.78, rgba(dark, 0.26));
  sheen.addColorStop(1, rgba(dark, 0.5));
  ctx.fillStyle = sheen;
  ctx.fillRect(-W * 1.2, -L * 1.06, W * 2.4, L * 1.1);

  /* Lit left wing. */
  const leftGrad = ctx.createLinearGradient(-W, -L * 0.6, -W * 0.08, -L * 0.56);
  leftGrad.addColorStop(0, rgba(WHITE, 0.3));
  leftGrad.addColorStop(0.34, rgba(light, 0.2));
  leftGrad.addColorStop(0.72, rgba(light, 0.06));
  leftGrad.addColorStop(1, rgba(light, 0.01));
  leftWingPath(ctx, W, L);
  ctx.fillStyle = leftGrad;
  ctx.fill();

  /* Cooler, deeper right wing for volume. */
  const rightGrad = ctx.createLinearGradient(W * 0.08, -L * 0.56, W, -L * 0.6);
  rightGrad.addColorStop(0, rgba(dark, 0.06));
  rightGrad.addColorStop(0.5, rgba(dark, 0.44));
  rightGrad.addColorStop(1, rgba(dark, 0.62));
  rightWingPath(ctx, W, L);
  ctx.fillStyle = rightGrad;
  ctx.fill();

  /* Raised central facet, like a cut ridge running toward the tip. */
  const ridgeGrad = ctx.createLinearGradient(-W * 0.52, 0, W * 0.52, 0);
  ridgeGrad.addColorStop(0, rgba(WHITE, 0.22));
  ridgeGrad.addColorStop(0.3, rgba(light, 0.16));
  ridgeGrad.addColorStop(0.56, rgba(light, 0.035));
  ridgeGrad.addColorStop(0.8, rgba(dark, 0.3));
  ridgeGrad.addColorStop(1, rgba(dark, 0.46));
  centralFacetPath(ctx, W, L);
  ctx.fillStyle = ridgeGrad;
  ctx.fill();

  /* Highlight sliver along the lit side of the ridge. */
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-0.06 * W, -0.12 * L, -0.32 * W, -0.31 * L, -0.50 * W, -0.56 * L);
  ctx.bezierCurveTo(-0.46 * W, -0.76 * L, -0.26 * W, -0.90 * L, 0, -0.975 * L);
  ctx.bezierCurveTo(-0.08 * W, -0.83 * L, -0.17 * W, -0.70 * L, -0.22 * W, -0.56 * L);
  ctx.bezierCurveTo(-0.15 * W, -0.34 * L, -0.03 * W, -0.15 * L, 0, 0);
  ctx.closePath();
  const sliverGrad = ctx.createLinearGradient(-W * 0.5, -L * 0.55, 0, -L * 0.55);
  sliverGrad.addColorStop(0, rgba(WHITE, 0.18));
  sliverGrad.addColorStop(1, rgba(WHITE, 0.02));
  ctx.fillStyle = sliverGrad;
  ctx.fill();

  /* Luminous crown toward the rounded tip. */
  const crown = ctx.createRadialGradient(0, -L * 0.9, 0, 0, -L * 0.9, L * 0.5);
  crown.addColorStop(0, rgba(WHITE, 0.12));
  crown.addColorStop(0.5, rgba(light, 0.05));
  crown.addColorStop(1, rgba(light, 0));
  ctx.fillStyle = crown;
  ctx.fillRect(-W * 1.2, -L * 1.05, W * 2.4, L * 0.64);

  /* Facet folds. */
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const foldLeft = ctx.createLinearGradient(0, 0, 0, -L);
  foldLeft.addColorStop(0, rgba(WHITE, 0));
  foldLeft.addColorStop(0.22, rgba(WHITE, 0.32));
  foldLeft.addColorStop(0.62, rgba(edge, 0.72));
  foldLeft.addColorStop(1, rgba(WHITE, 0.26));
  ctx.strokeStyle = foldLeft;
  ctx.lineWidth = Math.max(1, L * 0.0115);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-0.06 * W, -0.12 * L, -0.32 * W, -0.31 * L, -0.50 * W, -0.56 * L);
  ctx.bezierCurveTo(-0.46 * W, -0.76 * L, -0.26 * W, -0.90 * L, 0, -0.975 * L);
  ctx.stroke();

  ctx.strokeStyle = rgba(dark, 0.68);
  ctx.lineWidth = Math.max(1, L * 0.0105);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(0.06 * W, -0.12 * L, 0.32 * W, -0.31 * L, 0.50 * W, -0.56 * L);
  ctx.bezierCurveTo(0.46 * W, -0.76 * L, 0.26 * W, -0.90 * L, 0, -0.975 * L);
  ctx.stroke();

  /* Glossy inner reflection on the upper-left shoulder. */
  ctx.save();
  ctx.strokeStyle = rgba(WHITE, 0.48);
  ctx.lineWidth = Math.max(1, L * 0.0105);
  ctx.shadowColor = rgba(WHITE, 0.7);
  ctx.shadowBlur = L * 0.025;
  ctx.beginPath();
  ctx.moveTo(-W * 0.86, -L * 0.68);
  ctx.quadraticCurveTo(-W * 0.72, -L * 0.86, -W * 0.44, -L * 0.94);
  ctx.stroke();
  ctx.restore();

  /* Central vein. */
  const vein = ctx.createLinearGradient(0, -L * 0.1, 0, -L * 0.96);
  vein.addColorStop(0, rgba(WHITE, 0));
  vein.addColorStop(0.3, rgba(WHITE, 0.72));
  vein.addColorStop(0.75, rgba(WHITE, 0.58));
  vein.addColorStop(1, rgba(WHITE, 0));
  ctx.strokeStyle = vein;
  ctx.lineWidth = Math.max(0.8, L * 0.0085);
  ctx.beginPath();
  ctx.moveTo(0, -L * 0.1);
  ctx.lineTo(0, -L * 0.96);
  ctx.stroke();

  /* Warm bloom rising from the heart into the glass. */
  const baseGlow = ctx.createRadialGradient(0, L * 0.01, 0, 0, L * 0.01, L * 0.32);
  baseGlow.addColorStop(0, rgba(base, 0.26));
  baseGlow.addColorStop(0.45, rgba(base, 0.07));
  baseGlow.addColorStop(1, rgba(base, 0));
  ctx.fillStyle = baseGlow;
  ctx.fillRect(-W * 1.1, -L * 0.42, W * 2.2, L * 0.44);

  /* Frost dust suspended in the glass. */
  for (let i = 0; i < 7; i += 1) {
    const fx = (rng() * 1.5 - 0.75) * W;
    const fy = -L * (0.24 + rng() * 0.62);
    const fr = L * (0.0035 + rng() * 0.0055);
    ctx.fillStyle = rgba(WHITE, 0.22 + rng() * 0.32);
    ctx.beginPath();
    ctx.arc(fx, fy, fr, 0, TAU);
    ctx.fill();
  }

  /* Tiny baked-in glints. */
  drawSparkle(ctx, -W * 0.36, -L * 0.74, L * 0.025, 0.68);
  drawSparkle(ctx, W * 0.3, -L * 0.62, L * 0.014, 0.38);

  ctx.restore();

  /* Soft inner rim, then the bright frosted crystal edge. */
  ctx.save();
  outlinePath(ctx, W, L);
  ctx.strokeStyle = rgba(edge, 0.18);
  ctx.lineWidth = L * 0.032;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();

  ctx.save();
  outlinePath(ctx, W, L);
  const rim = ctx.createLinearGradient(-W, -L, W * 0.7, 0);
  rim.addColorStop(0, rgba(WHITE, 0.96));
  rim.addColorStop(0.34, rgba(edge, 0.92));
  rim.addColorStop(0.7, rgba(edge, 0.82));
  rim.addColorStop(1, rgba(WHITE, 0.88));
  ctx.strokeStyle = rim;
  ctx.lineWidth = Math.max(1.05, L * 0.0125);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.shadowColor = rgba(edge, 0.7);
  ctx.shadowBlur = L * 0.032;
  ctx.stroke();
  ctx.restore();

  ctx.save();
  outlinePath(ctx, W, L);
  ctx.strokeStyle = rgba(WHITE, 0.66);
  ctx.lineWidth = Math.max(0.65, L * 0.005);
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();

  return {
    canvas,
    cssW: canvasW / renderDpr,
    cssH: canvasH / renderDpr,
    baseX: baseX / renderDpr,
    baseY: baseY / renderDpr,
  };
}

/* ------------------------------------------------------------------ */
/*  Glow sprites                                                      */
/* ------------------------------------------------------------------ */

function paintCoreSprite(sidePx, warmth = 1) {
  const size = Math.max(96, Math.ceil(sidePx));
  const canvas = surface(size);
  const ctx = canvas.getContext('2d');
  const c = size / 2;
  const R = c;

  const bloom = ctx.createRadialGradient(c, c, 0, c, c, R);
  bloom.addColorStop(0, rgba(warmRgb([255, 246, 224], warmth), 1));
  bloom.addColorStop(0.03, rgba(warmRgb([255, 240, 210], warmth), 1));
  bloom.addColorStop(0.065, rgba(warmRgb([255, 220, 176], warmth), 0.94));
  bloom.addColorStop(0.11, rgba(warmRgb([255, 190, 160], warmth), 0.84));
  bloom.addColorStop(0.17, rgba(warmRgb([255, 158, 184], warmth), 0.66));
  bloom.addColorStop(0.24, rgba(warmRgb([248, 124, 188], warmth), 0.38));
  bloom.addColorStop(0.32, rgba(warmRgb([236, 112, 204], warmth), 0.16));
  bloom.addColorStop(0.44, rgba([216, 120, 228], 0.07));
  bloom.addColorStop(0.62, rgba([184, 136, 255], 0.025));
  bloom.addColorStop(0.82, rgba([176, 128, 250], 0.008));
  bloom.addColorStop(1, rgba([180, 130, 255], 0));
  ctx.fillStyle = bloom;
  ctx.beginPath();
  ctx.arc(c, c, R, 0, TAU);
  ctx.fill();

  /* Luminous golden pearl sitting in the middle of the rose glow. */
  const pearlR = R * 0.12;
  const pearl = ctx.createRadialGradient(c - R * 0.02, c - R * 0.025, 0, c, c, pearlR);
  pearl.addColorStop(0, rgba(warmRgb([255, 250, 232], warmth), 0.94));
  pearl.addColorStop(0.36, rgba(warmRgb([255, 226, 178], warmth), 0.66));
  pearl.addColorStop(0.66, rgba(warmRgb([255, 182, 164], warmth), 0.24));
  pearl.addColorStop(1, rgba(warmRgb([255, 170, 160], warmth), 0));
  ctx.fillStyle = pearl;
  ctx.beginPath();
  ctx.arc(c, c, pearlR, 0, TAU);
  ctx.fill();

  ctx.strokeStyle = rgba(warmRgb([255, 232, 206], warmth), 0.16);
  ctx.lineWidth = Math.max(1, size * 0.0055);
  ctx.beginPath();
  ctx.arc(c, c, R * 0.17, 0, TAU);
  ctx.stroke();

  return canvas;
}

function drawFlareRay(ctx, angle, length, halfWidth, alpha, color, core = FLARE_CORE) {
  ctx.save();
  ctx.rotate(angle);
  const grad = ctx.createLinearGradient(-length, 0, length, 0);
  grad.addColorStop(0, rgba(color, 0));
  grad.addColorStop(0.28, rgba(color, alpha * 0.16));
  grad.addColorStop(0.45, rgba(core, alpha * 0.72));
  grad.addColorStop(0.5, rgba(core, alpha));
  grad.addColorStop(0.55, rgba(core, alpha * 0.72));
  grad.addColorStop(0.72, rgba(color, alpha * 0.16));
  grad.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(-length, 0);
  ctx.quadraticCurveTo(0, -halfWidth * 1.6, length, 0);
  ctx.quadraticCurveTo(0, halfWidth * 1.6, -length, 0);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function paintFlareSprite(sidePx, warmth = 1) {
  const size = Math.max(128, Math.ceil(sidePx));
  const canvas = surface(size);
  const ctx = canvas.getContext('2d');
  const c = size / 2;
  ctx.translate(c, c);
  const core = warmRgb(FLARE_CORE, warmth);

  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, c * 0.7);
  halo.addColorStop(0, rgba(warmRgb([255, 236, 214], warmth), 0.1));
  halo.addColorStop(0.22, rgba(PINK, 0.08));
  halo.addColorStop(0.55, rgba(ROSE, 0.04));
  halo.addColorStop(0.78, rgba(ROSE, 0.018));
  halo.addColorStop(1, rgba(ROSE, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, c * 0.7, 0, TAU);
  ctx.fill();

  ctx.globalCompositeOperation = 'lighter';
  drawFlareRay(ctx, 0, c * 0.96, c * 0.022, 0.42, PINK, core);
  drawFlareRay(ctx, Math.PI / 2, c * 0.96, c * 0.022, 0.36, PINK, core);
  drawFlareRay(ctx, Math.PI / 4, c * 0.46, c * 0.014, 0.16, PINK, core);
  drawFlareRay(ctx, -Math.PI / 4, c * 0.46, c * 0.014, 0.16, PINK, core);

  return canvas;
}

const moteCache = new Map();
const MOTE_TINTS = {
  white: WHITE,
  ice: ICE,
  blue: [158, 204, 255],
  pink: PINK,
};

/* M12-A: one generation of pre-filtered mote variants, evicted on grade change. */
let moteVariantFilter = '';
let moteVariantKeys = [];

function buildMoteSprite(tintName) {
  const tint = MOTE_TINTS[tintName] ?? ICE;
  const size = 64;
  const canvas = surface(size);
  const ctx = canvas.getContext('2d');
  const c = size / 2;

  const glow = ctx.createRadialGradient(c, c, 0, c, c, c);
  glow.addColorStop(0, rgba(WHITE, 0.96));
  glow.addColorStop(0.1, rgba(tint, 0.82));
  glow.addColorStop(0.32, rgba(tint, 0.24));
  glow.addColorStop(1, rgba(tint, 0));
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(c, c, c, 0, TAU);
  ctx.fill();

  drawSparkle(ctx, c, c, size * 0.42, 0.9);
  return canvas;
}

function moteSprite(tintName, filter = '') {
  let sprite = moteCache.get(tintName);
  if (!sprite) {
    sprite = buildMoteSprite(tintName);
    moteCache.set(tintName, sprite);
  }
  if (!filter) return sprite;
  if (filter !== moteVariantFilter) {
    for (const variantKey of moteVariantKeys) moteCache.delete(variantKey);
    moteVariantKeys = [];
    moteVariantFilter = filter;
  }
  const variantKey = `${tintName}|${filter}`;
  let baked = moteCache.get(variantKey);
  if (!baked) {
    baked = bakeCanvasFilter(sprite, filter);
    moteCache.set(variantKey, baked);
    moteVariantKeys.push(variantKey);
  }
  return baked;
}

/* ------------------------------------------------------------------ */
/*  Flower                                                            */
/* ------------------------------------------------------------------ */

/**
 * Shared screen-space geometry of the bloom, its horizon and its reflection.
 * Other layers (the Milestone 3 network) use this to frame the flower without
 * ever crossing the bloom itself.
 */
export function flowerLayoutFor(width, height) {
  const cx = width * 0.5;
  const radius = Math.min(width * 0.41, height * 0.31) * SIZE_SCALE;
  const halfExtent = radius * HALF_EXTENT;

  /* Keep the whole bloom and its mirror image inside the viewport. */
  const spaceBelow = radius * (HORIZON_OFFSET + HALF_EXTENT * 2 * REFLECTION_SQUASH);
  const portrait = height > width * 1.3;
  const preferredCy = height * (portrait ? 0.46 : 0.36);
  const floorMargin = Math.max(8, height * 0.012);
  const cy = Math.min(preferredCy, height - spaceBelow - floorMargin);
  const horizon = cy + radius * HORIZON_OFFSET;

  return {
    cx,
    cy,
    radius,
    halfExtent,
    horizon,
    reflectionEnd: cy + spaceBelow,
  };
}

export function createFlower() {
  const rng = createRng(0xc0de1e);

  let width = 0;
  let height = 0;
  let dpr = 1;
  let quality = null;
  let renderDpr = 1;

  let cx = 0;
  let cy = 0;
  let radius = 0;
  let horizon = 0;
  let halfExtent = 0;

  let flowerCanvas = null;
  let flowerCtx = null;
  let mirrorCanvas = null;
  let mirrorCtx = null;
  let coreSprite = null;
  let flareSprite = null;

  /* M12-A: the bloom composition is rebuilt every frame, so its pre-filtered
     variants are re-baked into persistent scratch canvases (allocation-free)
     and blitted unfiltered instead of filtering three large draw operations. */
  let flowerScratch = null;
  let mirrorScratch = null;

  let rings = [];
  let petals = [];
  let motes = [];
  /* Resize-invariant gradients, rebuilt lazily after each resize. */
  let haloGradient = null;
  let poolGradient = null;
  let haloGradientFilter = null;
  let poolGradientFilter = null;
  /* M11-B: derived visual settings; neutral at glow 1, warmth 1. */
  let visualGlow = 1;
  let visualWarmth = 1;
  let builtWarmth = 1;

  function rebuildCoreSprites() {
    if (!radius) return;
    coreSprite = paintCoreSprite(radius * 1.22 * renderDpr, visualWarmth);
    flareSprite = paintFlareSprite(radius * 1.9 * renderDpr, visualWarmth);
    builtWarmth = visualWarmth;
  }

  function setVisualParams(params) {
    const nextGlow = params.flower.glow;
    const nextWarmth = params.flower.coreWarmth;
    const changed = nextGlow !== visualGlow || nextWarmth !== visualWarmth;
    visualGlow = nextGlow;
    visualWarmth = nextWarmth;
    if (visualWarmth !== builtWarmth) rebuildCoreSprites();
    return changed;
  }

  function buildRings() {
    rings = [];
    petals = [];

    RINGS.forEach((spec, ringIndex) => {
      const sprite = paintPetalSprite(
        radius * spec.length * renderDpr,
        spec,
        renderDpr,
        Math.floor(rng() * 0xffffffff),
      );

      const ring = {
        ...spec,
        index: ringIndex,
        sprite,
        cssW: sprite.cssW,
        cssH: sprite.cssH,
        baseX: sprite.baseX,
        baseY: sprite.baseY,
      };
      rings.push(ring);

      for (let i = 0; i < spec.count; i += 1) {
        petals.push({
          ring,
          order: i,
          angle: ring.offset + (i / spec.count) * TAU,
          sizeMod: 0.985 + rng() * 0.026,
          phase: rng() * TAU,
          speed: 0.55 + rng() * 0.35,
          swayMod: 0.82 + rng() * 0.36,
          alpha: spec.opacity * (0.94 + rng() * 0.06),
        });
      }
    });
  }

  function buildMotes() {
    motes = [];
    const count = Math.round(15 * Math.min(1.2, Math.max(0.75, quality?.areaFactor ?? 1)));
    const sizeScale = Math.max(0.62, Math.min(1.12, radius / 300));
    for (let i = 0; i < count; i += 1) {
      const roll = rng();
      motes.push({
        angle: rng() * TAU,
        orbit: radius * (0.98 + rng() * 0.4),
        speed: (rng() < 0.5 ? -1 : 1) * (0.012 + rng() * 0.022),
        phase: rng() * TAU,
        size: (8 + rng() * 9) * sizeScale,
        alpha: 0.38 + rng() * 0.44,
        tint: roll < 0.34 ? 'white' : roll < 0.62 ? 'ice' : roll < 0.82 ? 'blue' : 'pink',
        yScale: 0.82 + rng() * 0.12,
      });
    }
  }

  function resize(nextWidth, nextHeight, nextDpr, nextQuality) {
    width = nextWidth;
    height = nextHeight;
    dpr = nextDpr;
    quality = nextQuality;

    const layout = flowerLayoutFor(width, height);
    cx = layout.cx;
    cy = layout.cy;
    radius = layout.radius;
    halfExtent = layout.halfExtent;
    horizon = layout.horizon;

    renderDpr = Math.max(1, Math.min(dpr, 1.6));
    const layerSize = Math.max(2, Math.ceil(halfExtent * 2 * renderDpr));

    flowerCanvas = surface(layerSize);
    flowerCtx = flowerCanvas.getContext('2d');
    mirrorCanvas = surface(layerSize);
    mirrorCtx = mirrorCanvas.getContext('2d');

    coreSprite = paintCoreSprite(radius * 1.22 * renderDpr, visualWarmth);
    flareSprite = paintFlareSprite(radius * 1.9 * renderDpr, visualWarmth);
    builtWarmth = visualWarmth;

    buildRings();
    buildMotes();
    haloGradient = null;
    poolGradient = null;
    haloGradientFilter = null;
    poolGradientFilter = null;
  }

  function renderFlower(time, pointerX, pointerY, reveal = 1, reactive = null, buildMirror = true) {
    const fctx = flowerCtx;
    const layerSize = flowerCanvas.width;
    const cssSize = layerSize / renderDpr;
    const full = reveal >= 1;
    const r = full ? 1 : Math.max(0, reveal);
    /* Stage 7: optional audio-reactive profile; zeros keep the approved look. */
    const rOn = Boolean(reactive && reactive.active);
    const rBass = rOn ? reactive.bass : 0;
    const rMid = rOn ? reactive.mid : 0;
    const rHigh = rOn ? reactive.high : 0;
    const rSparkle = rOn ? reactive.sparkle : 0;
    const rIntensity = rOn ? reactive.intensity : 0;
    const rPulse = rOn ? reactive.pulse : 0;
    const rLowDetail = Boolean(rOn && reactive.lowDetail);

    fctx.setTransform(1, 0, 0, 1, 0, 0);
    fctx.globalAlpha = 1;
    fctx.globalCompositeOperation = 'source-over';
    fctx.clearRect(0, 0, layerSize, layerSize);

    /* Centre the local coordinate system on the flower heart. */
    fctx.setTransform(renderDpr, 0, 0, renderDpr, layerSize / 2, layerSize / 2);
    fctx.imageSmoothingEnabled = true;
    fctx.imageSmoothingQuality = 'high';
    fctx.lineCap = 'round';
    fctx.lineJoin = 'round';

    const pulse = 0.5 + 0.5 * Math.sin(time * 1.05);
    const rot = time * 0.016 + pointerX * 0.03;

    /* Deep icy aura that merges the petals into the surrounding space. */
    fctx.save();
    fctx.globalCompositeOperation = 'screen';
    if (!full) fctx.globalAlpha = smoothstep(0, 0.3, r);
    /* This halo must reach zero before the offscreen layer's edge. */
    const auraR = radius * (1.07 + 0.041 * Math.min(1, rBass + rPulse * 0.6));
    const auraLift = 1 + 0.63 * rBass + 0.35 * rIntensity + 0.12 * rPulse;
    const aura = fctx.createRadialGradient(0, 0, radius * 0.08, 0, 0, auraR);
    aura.addColorStop(0, rgba([255, 184, 220], Math.min(0.7, 0.055 * auraLift * visualGlow)));
    aura.addColorStop(0.3, rgba([150, 196, 255], Math.min(0.6, 0.055 * auraLift * visualGlow)));
    aura.addColorStop(0.62, rgba([92, 144, 255], Math.min(0.4, 0.028 * auraLift * visualGlow)));
    aura.addColorStop(1, rgba([80, 120, 255], 0));
    fctx.fillStyle = aura;
    fctx.beginPath();
    fctx.arc(0, 0, auraR, 0, TAU);
    fctx.fill();
    fctx.restore();

    /* Petals, back whorl to front whorl. */
    fctx.globalCompositeOperation = 'source-over';
    for (const ring of rings) {
      const ringBreath =
        1 +
        0.02 * Math.sin(time * 1.02 + ring.phase) +
        0.007 * Math.sin(time * 1.85 + ring.phase * 1.6) +
        0.016 * rMid +
        0.01 * rPulse;
      const depthTilt = pointerX * (0.006 + ring.index * 0.0015);
      const petalBoost = 1 + 0.14 * rMid;

      /* Staggered per-ring, per-petal opening window used only during awakening. */
      const openStart = ring.index * 0.09;
      const openDuration = 0.5;
      const staggerMax = full ? 0 : 1 - (openStart + openDuration);

      for (const petal of petals) {
        if (petal.ring !== ring) continue;

        let open = 1;
        if (!full) {
          const stagger = (petal.order / ring.count) * staggerMax;
          const local = Math.min(1, Math.max(0, (r - openStart - stagger) / openDuration));
          if (local <= 0) continue;
          open = easeOutCubic(local);
        }

        const sway = Math.sin(time * petal.speed + petal.phase) * ring.sway * petal.swayMod;
        const angle = petal.angle + rot + sway + depthTilt;
        const scale = petal.sizeMod * ringBreath * open;
        const curl = full ? 0 : (1 - open) * 0.44;

        fctx.save();
        fctx.rotate(angle + curl);
        const petalAlpha = full ? petal.alpha : petal.alpha * Math.min(1, open * 1.35);
        fctx.globalAlpha = Math.min(1, petalAlpha * petalBoost);
        fctx.drawImage(
          ring.sprite.canvas,
          -ring.baseX * scale,
          -ring.baseY * scale,
          ring.cssW * scale,
          ring.cssH * scale,
        );
        /* Mid-band petal illumination: a restrained additive pass on top of
           the glass petals. Kept low so peak-bloom light does not blow out
           the internal facets. Skipped on low quality to protect frame time. */
        if (rMid > 0.03 && !rLowDetail) {
          fctx.globalCompositeOperation = 'lighter';
          fctx.globalAlpha = Math.min(0.28, petalAlpha * petalBoost * 0.07 * rMid);
          fctx.drawImage(
            ring.sprite.canvas,
            -ring.baseX * scale,
            -ring.baseY * scale,
            ring.cssW * scale,
            ring.cssH * scale,
          );
        }
        fctx.restore();
      }
    }

    /* Warm rose-white heart, layered over the bases of the inner petals. */
    const corePulse =
      (0.86 + 0.055 * Math.sin(time * 1.3)) *
      Math.min(1.22, 1 + 0.28 * rBass + 0.14 * rIntensity + 0.1 * rPulse);
    const coreScale =
      (1 + 0.035 * Math.sin(time * 1.1 + 0.5)) *
      (1 + 0.045 * rBass + 0.026 * rPulse);
    const coreCss = coreSprite.width / renderDpr;
    const coreOpen = full ? 1 : easeOutCubic(Math.min(1, Math.max(0, (r - 0.56) / 0.44)));
    if (coreOpen > 0.001) {
      fctx.save();
      fctx.globalCompositeOperation = 'source-over';
      fctx.globalAlpha =
        visualGlow === 1 ? corePulse * coreOpen : Math.min(1, corePulse * coreOpen * visualGlow);
      const litCoreScale = coreScale * coreOpen;
      fctx.drawImage(
        coreSprite,
        (-coreCss * litCoreScale) / 2,
        (-coreCss * litCoreScale) / 2,
        coreCss * litCoreScale,
        coreCss * litCoreScale,
      );
      fctx.restore();
    }

    const flareCss = flareSprite.width / renderDpr;
    const flareOpen = coreOpen;
    if (flareOpen > 0.001) {
      const flareScale =
        (0.88 +
          0.07 * Math.sin(time * 1.4 + 0.8) +
          pulse * 0.03 +
          0.03 * rBass +
          0.06 * rSparkle) *
        flareOpen;
      fctx.save();
      fctx.globalCompositeOperation = 'screen';
      fctx.globalAlpha = Math.min(
        1,
        (0.28 + 0.055 * Math.sin(time * 1.7)) *
          (1 + 0.22 * rHigh + 0.24 * rIntensity + 0.1 * rPulse) *
          flareOpen *
          visualGlow,
      );
      fctx.rotate(-0.18 + time * 0.022 + pointerY * 0.02);
      fctx.drawImage(
        flareSprite,
        (-flareCss * flareScale) / 2,
        (-flareCss * flareScale) / 2,
        flareCss * flareScale,
        flareCss * flareScale,
      );
      fctx.restore();
    }

    /* High-frequency sparkle highlights twinkle on the petal shoulders. */
    if (flareOpen > 0.5 && rSparkle > 0.02) {
      const sparkleCount = rLowDetail ? 1 : 3;
      for (let i = 0; i < sparkleCount; i += 1) {
        const tw = 0.5 + 0.5 * Math.sin(time * (1.9 + i * 0.37) + i * 2.1 + 0.6);
        const lift = Math.min(1, rSparkle * (0.35 + 0.65 * tw));
        if (lift <= 0.02) continue;
        const sx = i === 0 ? -radius * 0.5 : i === 1 ? radius * 0.46 : radius * 0.1;
        const sy = i === 0 ? -radius * 0.58 : i === 1 ? -radius * 0.34 : -radius * 0.9;
        const sr = radius * (0.032 + 0.022 * tw + 0.012 * i);
        fctx.save();
        fctx.globalCompositeOperation = 'lighter';
        drawSparkle(fctx, sx, sy, sr, Math.min(0.85, 0.55 * lift));
        fctx.restore();
      }
    }

    if (buildMirror) buildMirrorCanvas(mirrorCtx, flowerCanvas);

    return cssSize;
  }

  function buildMirrorCanvas(mctx, source) {
    const layerSize = source.width;
    mctx.setTransform(1, 0, 0, 1, 0, 0);
    mctx.globalAlpha = 1;
    mctx.globalCompositeOperation = 'source-over';
    mctx.clearRect(0, 0, layerSize, layerSize);

    /* Vertical flip around the mirror canvas' horizontal mid-line. */
    mctx.save();
    mctx.translate(0, layerSize);
    mctx.scale(1, -1);
    mctx.drawImage(source, 0, 0);
    mctx.restore();

    /* Strongest at the horizon (flower's lower edge), fading with distance. */
    mctx.globalCompositeOperation = 'destination-in';
    const mask = mctx.createLinearGradient(0, layerSize * 0.04, 0, layerSize);
    mask.addColorStop(0, 'rgba(0, 0, 0, 0.96)');
    mask.addColorStop(0.24, 'rgba(0, 0, 0, 0.88)');
    mask.addColorStop(0.54, 'rgba(0, 0, 0, 0.76)');
    mask.addColorStop(0.8, 'rgba(0, 0, 0, 0.44)');
    mask.addColorStop(0.94, 'rgba(0, 0, 0, 0.16)');
    mask.addColorStop(1, 'rgba(0, 0, 0, 0)');
    mctx.fillStyle = mask;
    mctx.fillRect(0, 0, layerSize, layerSize);
    mctx.globalCompositeOperation = 'source-over';
  }

  function ensureMirrorScratch(size) {
    if (!mirrorScratch || mirrorScratch.width !== size || mirrorScratch.height !== size) {
      mirrorScratch = surface(size);
    }
    return mirrorScratch;
  }

  function drawStageGlow(ctx, dx, dy, time, alpha = 1, reactive = null) {
    if (alpha <= 0.002) return;
    const rOn = Boolean(reactive && reactive.active);
    const rBass = rOn ? reactive.bass : 0;
    const rIntensity = rOn ? reactive.intensity : 0;
    const rPulse = rOn ? reactive.pulse : 0;
    const bakeFilter = isSceneBakeEnabled() ? getBakeFilters().flower : '';
    const glowColor = (rgb, a) => (bakeFilter ? gradeRgba(bakeFilter, rgb, a) : rgba(rgb, a));
    ctx.save();
    if (bakeFilter) ctx.filter = 'none';
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = Math.min(
      1,
      alpha * (1 + 0.39 * rIntensity + 0.26 * rBass + 0.12 * rPulse) * visualGlow,
    );

    /* Cool halo behind the bloom. The gradient lives in local coordinates so
       it is cached across frames and moved by translation alone. */
    const haloR = radius * 1.72;
    if (!haloGradient || haloGradientFilter !== bakeFilter) {
      haloGradientFilter = bakeFilter;
      haloGradient = ctx.createRadialGradient(
        0,
        0,
        radius * 0.12,
        0,
        0,
        haloR,
      );
      haloGradient.addColorStop(0, glowColor([168, 208, 255], 0.13));
      haloGradient.addColorStop(0.42, glowColor([96, 142, 255], 0.09));
      haloGradient.addColorStop(0.75, glowColor([120, 96, 230], 0.038));
      haloGradient.addColorStop(1, glowColor([80, 80, 220], 0));
    }
    ctx.save();
    ctx.translate(cx + dx, cy + dy);
    ctx.fillStyle = haloGradient;
    ctx.beginPath();
    ctx.arc(0, 0, haloR, 0, TAU);
    ctx.fill();
    ctx.restore();

    /* Soft pool of light where the flower meets its reflection. */
    const poolW =
      radius *
      (1.5 + 0.04 * Math.sin(time * 0.8) + 0.086 * rBass + 0.042 * rPulse);
    const poolH = radius * (0.2 + 0.022 * rIntensity);
    if (!poolGradient || poolGradientFilter !== bakeFilter) {
      poolGradientFilter = bakeFilter;
      poolGradient = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
      poolGradient.addColorStop(0, glowColor(ICE, 0.18));
      poolGradient.addColorStop(0.35, glowColor([130, 178, 255], 0.09));
      poolGradient.addColorStop(0.72, glowColor([100, 126, 240], 0.03));
      poolGradient.addColorStop(1, glowColor([100, 126, 240], 0));
    }
    ctx.save();
    ctx.translate(cx + dx, horizon + dy * 0.5);
    ctx.scale(poolW / radius, poolH / radius);
    ctx.fillStyle = poolGradient;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, TAU);
    ctx.fill();
    ctx.restore();

    ctx.restore();
  }

  function drawMotes(ctx, time, pointerX, pointerY, alpha = 1, reactive = null, bakeFilter = '') {
    if (!motes.length || alpha <= 0.002) return;
    const rOn = Boolean(reactive && reactive.active);
    const rBass = rOn ? reactive.bass : 0;
    const rHigh = rOn ? reactive.high : 0;
    const rSparkle = rOn ? reactive.sparkle : 0;
    const rIntensity = rOn ? reactive.intensity : 0;
    const rPulse = rOn ? reactive.pulse : 0;
    const glowBoost =
      (1 + 0.51 * rHigh + 0.21 * rIntensity + 0.25 * rSparkle) * visualGlow;
    ctx.save();
    if (bakeFilter) ctx.filter = 'none';
    ctx.globalCompositeOperation = 'screen';
    for (const mote of motes) {
      const angle =
        mote.angle +
        time * mote.speed +
        pointerX * 0.05 +
        rBass * 0.26 +
        rPulse * 0.19;
      const orbit =
        mote.orbit *
        (1 +
          0.035 * Math.sin(time * 0.45 + mote.phase) +
          0.058 * rBass +
          0.042 * rPulse);
      const x = cx + Math.cos(angle) * orbit + pointerX * radius * 0.016;
      const y =
        cy +
        Math.sin(angle) * orbit * mote.yScale +
        pointerY * radius * 0.012 -
        Math.cos(time * 0.55 + mote.phase) * radius * 0.035;
      const twinkle = Math.min(
        1,
        (0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(time * 1.65 + mote.phase), 2)) *
          (1 + 0.46 * rHigh + 0.18 * rSparkle),
      );
      const size =
        mote.size *
        (0.72 + 0.28 * twinkle) *
        (1 + 0.16 * rHigh + 0.07 * rPulse);
      ctx.globalAlpha = Math.min(1, mote.alpha * twinkle * alpha * glowBoost);
      ctx.drawImage(
        moteSprite(mote.tint, bakeFilter),
        x - size / 2,
        y - size / 2,
        size,
        size,
      );
    }
    ctx.restore();
  }

  /**
   * Paints the bloom. `reveal` (0..1) animates the awakening unfold; omitting
   * it or passing 1 renders the approved flower exactly as before. `opacity`
   * (0..1) lets later milestones dissolve the whole bloom with the landscape.
   */
  function draw(
    ctx,
    time,
    pointerX,
    pointerY,
    reveal = 1,
    opacity = 1,
    reactive = null,
  ) {
    if (!flowerCanvas || !mirrorCanvas) return;

    const fade = clamp(opacity, 0, 1);
    if (fade <= 0.0001) return;

    const full = reveal == null || reveal >= 1;
    const r = full ? 1 : Math.min(1, Math.max(0, reveal));
    if (r <= 0.0001) return;

    const dx = pointerX * radius * 0.016;
    const dy = pointerY * radius * 0.012;
    const bakeFilter = isSceneBakeEnabled() ? getBakeFilters().flower : '';
    const cssSize = renderFlower(time, pointerX, pointerY, r, reactive, !bakeFilter);

    /* M12-A: with baking enabled, filter the freshly rebuilt bloom once per
       frame into a persistent scratch canvas and derive the floor reflection
       from that already-graded image (colour filtering and the alpha mask
       commute), saving the second full-layer filter pass and the unfiltered
       mirror composition. */
    if (bakeFilter) {
      flowerScratch = bakeCanvasFilterInto(flowerScratch, flowerCanvas, bakeFilter);
      mirrorScratch = ensureMirrorScratch(flowerScratch.width);
      buildMirrorCanvas(mirrorScratch.getContext('2d'), flowerScratch);
    }

    const stageAlpha = (full ? 1 : smoothstep(0, 0.22, r)) * fade;
    const mirrorAlpha = (full ? 1 : smoothstep(0.36, 0.86, r)) * fade;
    const flowerAlpha = (full ? 1 : smoothstep(0, 0.12, r)) * fade;
    const motesAlpha = (full ? 1 : smoothstep(0.7, 1, r)) * fade;

    drawStageGlow(ctx, dx, dy, time, stageAlpha, reactive);

    if (mirrorAlpha > 0.002) {
      /* Reflection first: the complete, mirrored bloom faded into the floor. */
      ctx.save();
      if (bakeFilter) ctx.filter = 'none';
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = mirrorAlpha;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(
        bakeFilter ? mirrorScratch : mirrorCanvas,
        cx - cssSize / 2 + dx,
        horizon + dy * 0.5,
        cssSize,
        cssSize * REFLECTION_SQUASH,
      );
      /* A soft screen pass keeps the mirror image luminous under the scene haze. */
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = 0.42 * mirrorAlpha;
      ctx.drawImage(
        bakeFilter ? mirrorScratch : mirrorCanvas,
        cx - cssSize / 2 + dx,
        horizon + dy * 0.5,
        cssSize,
        cssSize * REFLECTION_SQUASH,
      );
      ctx.restore();
    }

    /* The flower itself, crisp and unobscured. */
    ctx.save();
    if (bakeFilter) ctx.filter = 'none';
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = flowerAlpha;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      bakeFilter ? flowerScratch : flowerCanvas,
      cx - cssSize / 2 + dx,
      cy - cssSize / 2 + dy,
      cssSize,
      cssSize,
    );
    ctx.restore();

    drawMotes(ctx, time, pointerX, pointerY, motesAlpha, reactive, bakeFilter);
  }

  return { resize, setVisualParams, draw };
}
