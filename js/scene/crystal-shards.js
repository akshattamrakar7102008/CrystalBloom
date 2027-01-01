import { clamp, createRng } from '../core/random.js?v=9';
import { AWAKENING } from './awakening.js?v=12';
import { COLORS, rgba, warmRgb } from './palette.js?v=10';
import {
  bakeCanvasFilter,
  getBakeFilters,
  gradeRgba,
  isSceneBakeEnabled,
} from './sprite-bake.js?v=3';
import { dotSprite, glowSprite, starSprite } from './sprites.js?v=12';

const TAU = Math.PI * 2;

/*
 * Milestone 6 — floating crystal shards.
 *
 * The sequence begins when the Milestone 4 landscape transition, started from
 * the Milestone 5 awakening hand-off, has completed. The meadow dissolves back
 * into deep space, star-dust condenses into two crystal anchors, and the
 * crystals settle into a slow float. `formationStart` is the clean hand-off
 * point for the Milestone 7 crystal formation sequence.
 */
const LANDSCAPE_DURATION = 11;
const START = AWAKENING.landscapeStart + LANDSCAPE_DURATION;

export const SHARDS = Object.freeze({
  start: START,
  returnStart: START + 0.35,
  condenseStart: START + 0.85,
  returnEnd: START + 2.55,
  largeAt: START + 3.05,
  smallAt: START + 3.4,
  settleAt: START + 4.25,
  formationStart: START + 6.4,
});

/* ------------------------------------------------------------------ */
/*  Math helpers                                                       */
/* ------------------------------------------------------------------ */

function smoothstep(edge0, edge1, value) {
  const t = clamp((value - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function easeInOutCubic(value) {
  const x = clamp(value, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function easeOutCubic(value) {
  const x = clamp(value, 0, 1);
  return 1 - Math.pow(1 - x, 3);
}

function rgbMix(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

function pickFrom(rng, list) {
  return list[Math.min(list.length - 1, Math.floor(rng() * list.length))];
}

/* ------------------------------------------------------------------ */
/*  Sprites                                                            */
/* ------------------------------------------------------------------ */

const flakeCache = new Map();

/** Delicate six-arm snowflake sprite, crisp enough to read at small sizes. */
function snowflakeSprite(variant, tintName) {
  const key = `${variant}:${tintName}`;
  const cached = flakeCache.get(key);
  if (cached) return cached;

  const size = 80;
  const c = size / 2;
  const reach = 30;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const tint = COLORS[tintName] ?? COLORS.ice;

  const halo = ctx.createRadialGradient(c, c, 0, c, c, c);
  halo.addColorStop(0, rgba(COLORS.white, 0.36));
  halo.addColorStop(0.24, rgba(tint, 0.2));
  halo.addColorStop(0.6, rgba(tint, 0.05));
  halo.addColorStop(1, rgba(tint, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(c, c, c, 0, TAU);
  ctx.fill();

  ctx.translate(c, c);
  ctx.rotate((variant * Math.PI) / 6 + 0.1);
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const arm = (width, alpha, color) => {
    ctx.strokeStyle = rgba(color, alpha);
    ctx.lineWidth = width;
    ctx.beginPath();
    for (let i = 0; i < 6; i += 1) {
      ctx.save();
      ctx.rotate((i * TAU) / 6);
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -reach);
      ctx.moveTo(0, -reach * 0.46);
      ctx.lineTo(reach * 0.27, -reach * 0.72);
      ctx.moveTo(0, -reach * 0.46);
      ctx.lineTo(-reach * 0.27, -reach * 0.72);
      ctx.moveTo(0, -reach * 0.75);
      ctx.lineTo(reach * 0.18, -reach * 0.93);
      ctx.moveTo(0, -reach * 0.75);
      ctx.lineTo(-reach * 0.18, -reach * 0.93);
      if (variant === 1) {
        ctx.moveTo(0, -reach * 0.25);
        ctx.lineTo(reach * 0.12, -reach * 0.39);
        ctx.moveTo(0, -reach * 0.25);
        ctx.lineTo(-reach * 0.12, -reach * 0.39);
      }
      ctx.stroke();
      ctx.restore();
    }
  };

  arm(5.6, 0.16, tint);
  arm(3.0, 0.46, tint);
  arm(1.35, 0.98, COLORS.white);

  ctx.strokeStyle = rgba(COLORS.ice, 0.68);
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  for (let i = 0; i < 6; i += 1) {
    const a = (i * TAU) / 6;
    const x = Math.cos(a) * reach * 0.24;
    const y = Math.sin(a) * reach * 0.24;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.stroke();

  ctx.fillStyle = rgba(COLORS.white, 0.98);
  ctx.beginPath();
  ctx.arc(0, 0, 2.7, 0, TAU);
  ctx.fill();

  flakeCache.set(key, canvas);
  return canvas;
}

/* M12-A: filtered snowflake variants, kept per filter generation. */
const flakeVariantGenerations = new Map();

function filteredFlakeSprite(variant, tintName, filter) {
  if (!filter) return snowflakeSprite(variant, tintName);
  let keys = flakeVariantGenerations.get(filter);
  if (!keys) {
    keys = new Map();
    flakeVariantGenerations.set(filter, keys);
    while (flakeVariantGenerations.size > 6) {
      flakeVariantGenerations.delete(flakeVariantGenerations.keys().next().value);
    }
  }
  const key = `${variant}:${tintName}`;
  let canvas = keys.get(key);
  if (!canvas) {
    canvas = bakeCanvasFilter(snowflakeSprite(variant, tintName), filter);
    keys.set(key, canvas);
  }
  return canvas;
}

/* ------------------------------------------------------------------ */
/*  Facet palette (quantised so the frame loop creates no gradients)   */
/* ------------------------------------------------------------------ */

function buildRamp(low, mid, high, alpha) {
  const ramp = new Array(16);
  for (let i = 0; i < 16; i += 1) {
    const t = i / 15;
    const color =
      t < 0.5 ? rgbMix(low, mid, t * 2) : rgbMix(mid, high, (t - 0.5) * 2);
    ramp[i] = rgba(color, alpha);
  }
  return Object.freeze(ramp);
}

const FACET_RAMPS = Object.freeze({
  ice: Object.freeze({
    fill: buildRamp([30, 58, 140], [108, 168, 255], [226, 244, 255], 0.5),
    edge: buildRamp([112, 184, 255], [190, 230, 255], [255, 255, 255], 0.84),
    glow: buildRamp([64, 138, 255], [126, 196, 255], [206, 238, 255], 0.22),
  }),
  cyan: Object.freeze({
    fill: buildRamp([28, 80, 152], [104, 206, 255], [224, 250, 255], 0.46),
    edge: buildRamp([104, 204, 255], [172, 240, 255], [244, 255, 255], 0.78),
    glow: buildRamp([54, 156, 255], [102, 220, 255], [194, 246, 255], 0.2),
  }),
  violet: Object.freeze({
    fill: buildRamp([42, 58, 146], [134, 158, 255], [232, 240, 255], 0.48),
    edge: buildRamp([132, 164, 255], [192, 212, 255], [250, 252, 255], 0.8),
    glow: buildRamp([88, 106, 255], [142, 174, 255], [214, 228, 255], 0.2),
  }),
});

const BACK_FILL_RAMP = buildRamp([18, 38, 102], [46, 82, 184], [112, 162, 255], 0.2);
const BACK_EDGE_RAMP = buildRamp([62, 110, 210], [98, 154, 246], [170, 208, 255], 0.34);

/* Light direction in view space (from upper-left, slightly toward camera). */
const LIGHT_X = -0.43;
const LIGHT_Y = -0.58;
const LIGHT_Z = 0.69;

/* ------------------------------------------------------------------ */
/*  3D crystal geometry                                                */
/* ------------------------------------------------------------------ */

const RING = 6;
const TOP_VERTEX = 0;
const UPPER_BASE = 1;
const LOWER_BASE = 1 + RING;
const BOTTOM_VERTEX = 1 + RING * 2;
const VERTEX_COUNT = BOTTOM_VERTEX + 1;
const FACE_COUNT = RING * 4;

function readVertex(verts, index) {
  return [verts[index * 3], verts[index * 3 + 1], verts[index * 3 + 2]];
}

function orientFace(verts, face) {
  const a = readVertex(verts, face.a);
  const b = readVertex(verts, face.b);
  const c = readVertex(verts, face.c);
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const cx = (a[0] + b[0] + c[0]) / 3;
  const cy = (a[1] + b[1] + c[1]) / 3;
  const cz = (a[2] + b[2] + c[2]) / 3;
  if (nx * cx + ny * cy + nz * cz < 0) {
    const swap = face.b;
    face.b = face.c;
    face.c = swap;
  }
  return face;
}

/**
 * A faceted crystal bipyramid with a staggered antiprism belt: 14 vertices
 * and 24 triangular faces. Faces are oriented outward so back faces read as
 * soft internal reflections while front faces catch the icy key light.
 */
function buildGeometry(seed) {
  const rng = createRng(seed);
  const verts = new Float32Array(VERTEX_COUNT * 3);
  const setVertex = (index, x, y, z) => {
    verts[index * 3] = x;
    verts[index * 3 + 1] = y;
    verts[index * 3 + 2] = z;
  };

  setVertex(
    TOP_VERTEX,
    (rng() - 0.5) * 0.12,
    -0.96,
    (rng() - 0.5) * 0.08,
  );

  const phase = (rng() - 0.5) * 0.32;
  for (let k = 0; k < RING; k += 1) {
    const angle = phase + (k * TAU) / RING;
    const radius = 0.52 + (rng() - 0.5) * 0.1;
    setVertex(
      UPPER_BASE + k,
      Math.cos(angle) * radius,
      -0.17 + (rng() - 0.5) * 0.08,
      Math.sin(angle) * radius * 0.62,
    );
  }

  for (let k = 0; k < RING; k += 1) {
    const angle = phase + TAU / 12 + (k * TAU) / RING;
    const radius = 0.47 + (rng() - 0.5) * 0.1;
    setVertex(
      LOWER_BASE + k,
      Math.cos(angle) * radius,
      0.2 + (rng() - 0.5) * 0.07,
      Math.sin(angle) * radius * 0.58,
    );
  }

  setVertex(
    BOTTOM_VERTEX,
    (rng() - 0.5) * 0.12,
    0.9,
    (rng() - 0.5) * 0.08,
  );

  const faces = [];
  const addFace = (a, b, c, kind) => {
    const face = { a, b, c, kind, delay: rng() * 0.38, hue: rng() };
    faces.push(orientFace(verts, face));
  };

  for (let k = 0; k < RING; k += 1) {
    const k1 = (k + 1) % RING;
    addFace(TOP_VERTEX, UPPER_BASE + k, UPPER_BASE + k1, 0);
    addFace(UPPER_BASE + k, UPPER_BASE + k1, LOWER_BASE + k, 1);
    addFace(LOWER_BASE + k, UPPER_BASE + k1, LOWER_BASE + k1, 1);
    addFace(BOTTOM_VERTEX, LOWER_BASE + k, LOWER_BASE + k1, 2);
  }

  return { verts, faces };
}

const GEOMETRIES = Object.freeze([
  buildGeometry(0x51a7c1),
  buildGeometry(0x51a7c2),
  buildGeometry(0x51a7c3),
  buildGeometry(0x51a7c4),
  buildGeometry(0x51a7c5),
]);

/*
 * Shard clusters. Offsets, scales and rotZ are in crystal-radius units.
 * The main shard is drawn last (in front of the side wings). `delay` staggers
 * the facet reveal so the geometry seems to assemble out of the star-dust.
 */
const LARGE_SHARDS = Object.freeze([
  {
    geo: 0,
    ox: -0.23,
    oy: 0.21,
    scale: 0.45,
    stretchX: 0.92,
    rotZ: -0.8,
    alpha: 0.7,
    delay: 0.13,
    phase: 1.7,
    pitch: 0.1,
    pitchSpeed: 0.19,
    pitchAmp: 0.07,
    yaw: 2.1,
    yawSpeed: -0.085,
    tint: 'cyan',
  },
  {
    geo: 1,
    ox: 0.3,
    oy: 0.08,
    scale: 0.56,
    stretchX: 0.9,
    rotZ: 0.58,
    alpha: 0.8,
    delay: 0.07,
    phase: 3.4,
    pitch: 0.14,
    pitchSpeed: 0.16,
    pitchAmp: 0.06,
    yaw: 0.8,
    yawSpeed: 0.1,
    tint: 'cyan',
  },
  {
    geo: 2,
    ox: 0.02,
    oy: 0.01,
    scale: 0.93,
    stretchX: 1.0,
    rotZ: 0.13,
    alpha: 1.0,
    delay: 0.0,
    phase: 0.4,
    pitch: 0.12,
    pitchSpeed: 0.21,
    pitchAmp: 0.06,
    yaw: 0.35,
    yawSpeed: 0.15,
    tint: 'ice',
  },
]);

const SMALL_SHARDS = Object.freeze([
  {
    geo: 3,
    ox: -0.17,
    oy: 0.14,
    scale: 0.34,
    stretchX: 0.9,
    rotZ: -0.82,
    alpha: 0.66,
    delay: 0.13,
    phase: 2.2,
    pitch: 0.1,
    pitchSpeed: 0.22,
    pitchAmp: 0.07,
    yaw: 1.4,
    yawSpeed: -0.11,
    tint: 'violet',
  },
  {
    geo: 4,
    ox: 0.21,
    oy: 0.09,
    scale: 0.43,
    stretchX: 0.9,
    rotZ: 0.7,
    alpha: 0.76,
    delay: 0.06,
    phase: 4.2,
    pitch: 0.13,
    pitchSpeed: 0.18,
    pitchAmp: 0.06,
    yaw: 3.0,
    yawSpeed: 0.12,
    tint: 'violet',
  },
  {
    geo: 1,
    ox: 0.0,
    oy: 0.02,
    scale: 0.88,
    stretchX: 0.98,
    rotZ: -0.1,
    alpha: 0.96,
    delay: 0.0,
    phase: 1.1,
    pitch: 0.11,
    pitchSpeed: 0.24,
    pitchAmp: 0.07,
    yaw: 2.4,
    yawSpeed: 0.14,
    tint: 'violet',
  },
]);

/* Per-frame scratch buffers — no vertex or sort allocations in the loop. */
const scratchX = new Float32Array(VERTEX_COUNT);
const scratchY = new Float32Array(VERTEX_COUNT);
const scratchZ = new Float32Array(VERTEX_COUNT);
const faceDepth = new Float32Array(FACE_COUNT);
const faceOrder = new Int32Array(FACE_COUNT);

/* ------------------------------------------------------------------ */
/*  Anchor layout                                                      */
/* ------------------------------------------------------------------ */

function buildLayout(width, height) {
  const portrait = height > width * 1.18;
  let largeRadius;
  let largeX;
  let largeY;

  if (portrait) {
    largeRadius = clamp(Math.min(width * 0.265, height * 0.142), 72, 205);
    largeX = width * 0.62;
    largeY = height * 0.305;
  } else {
    largeRadius = clamp(Math.min(width * 0.155, height * 0.225), 92, 218);
    largeX = width * 0.635;
    largeY = height * 0.395;
  }

  const smallRadius = largeRadius * 0.56;
  const smallX = width * (portrait ? 0.42 : 0.355);
  const smallY = height * (portrait ? 0.675 : 0.655);

  return {
    portrait,
    unit: clamp(Math.min(width, height) / 900, 0.62, 1.1),
    anchors: [
      {
        id: 'primary',
        x: largeX,
        y: largeY,
        radius: largeRadius,
        coreOffsetX: 0.0,
        coreOffsetY: 0.055,
        phase: 0.6,
        bobAmp: 0.045,
        depth: 1.0,
      },
      {
        id: 'companion',
        x: smallX,
        y: smallY,
        radius: smallRadius,
        coreOffsetX: 0.0,
        coreOffsetY: 0.045,
        phase: 3.9,
        bobAmp: 0.058,
        depth: 0.78,
      },
    ],
  };
}

/* ------------------------------------------------------------------ */
/*  Crystal shards scene                                               */
/* ------------------------------------------------------------------ */

const SCREEN_CENTER = { x: 0, y: 0 };
const SEED_DIAMOND = Object.freeze({
  fill: rgba([255, 206, 154], 0.86),
  rim: rgba([255, 236, 204], 0.9),
});

/* M12-A: JS colour-matrix graded facet ramps (solid strokes/fills only). */
const RGBA_CSS = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([0-9.]+)\)$/;
const gradedRampGenerations = new Map();

function gradeRamp(ramp, filter) {
  const out = new Array(16);
  for (let i = 0; i < 16; i += 1) {
    const match = RGBA_CSS.exec(ramp[i]);
    out[i] = gradeRgba(
      filter,
      [Number(match[1]), Number(match[2]), Number(match[3])],
      Number(match[4]),
    );
  }
  return Object.freeze(out);
}

const NEUTRAL_RAMP_SET = Object.freeze({
  facets: FACET_RAMPS,
  backFill: BACK_FILL_RAMP,
  backEdge: BACK_EDGE_RAMP,
  seedFill: SEED_DIAMOND.fill,
  seedRim: SEED_DIAMOND.rim,
  sliverWhite: rgba(COLORS.white, 1),
  sliverCyan: rgba(COLORS.cyan, 1),
  sliverLavender: rgba(COLORS.lavender, 1),
});

function rampsForFilter(filter) {
  if (!filter) return NEUTRAL_RAMP_SET;
  let set = gradedRampGenerations.get(filter);
  if (set) return set;
  const gradedFacets = {};
  for (const tintName of Object.keys(FACET_RAMPS)) {
    const src = FACET_RAMPS[tintName];
    gradedFacets[tintName] = Object.freeze({
      fill: gradeRamp(src.fill, filter),
      edge: gradeRamp(src.edge, filter),
      glow: gradeRamp(src.glow, filter),
    });
  }
  set = Object.freeze({
    facets: Object.freeze(gradedFacets),
    backFill: gradeRamp(BACK_FILL_RAMP, filter),
    backEdge: gradeRamp(BACK_EDGE_RAMP, filter),
    seedFill: gradeRgba(filter, [255, 206, 154], 0.86),
    seedRim: gradeRgba(filter, [255, 236, 204], 0.9),
    sliverWhite: gradeRgba(filter, COLORS.white, 1),
    sliverCyan: gradeRgba(filter, COLORS.cyan, 1),
    sliverLavender: gradeRgba(filter, COLORS.lavender, 1),
  });
  gradedRampGenerations.set(filter, set);
  while (gradedRampGenerations.size > 6) {
    gradedRampGenerations.delete(gradedRampGenerations.keys().next().value);
  }
  return set;
}

export function createCrystalShards() {
  let width = 0;
  let height = 0;
  let unit = 1;
  let anchors = [];
  let orbiters = [];
  let ambient = [];
  let dust = [];

  let styleCtx = null;
  let styleWarmth = 1;
  let coreGradient = null;
  let coreHotGradient = null;
  /* M11-B: derived visual settings; neutral at glow 1, warmth 1. */
  let visualGlow = 1;
  let visualWarmth = 1;
  /* M12-A: active colour filter during a baked pass (empty when neutral). */
  let activeBake = '';

  function resolveParticleSprite(o) {
    if (!activeBake) return o.sprite;
    if (o.spriteFilter === activeBake) return o.spriteBaked;
    let baked;
    if (o.spriteKind === 'flake') {
      baked = filteredFlakeSprite(o.spriteVariant, o.spriteTint, activeBake);
    } else if (o.spriteKind === 'star') {
      baked = starSprite(o.spriteTint, activeBake);
    } else {
      baked = dotSprite(o.spriteTint, activeBake);
    }
    o.spriteFilter = activeBake;
    o.spriteBaked = baked;
    return baked;
  }

  function setVisualParams(params) {
    const nextGlow = params.flower.glow;
    const nextWarmth = params.flower.coreWarmth;
    const changed = nextGlow !== visualGlow || nextWarmth !== visualWarmth;
    visualGlow = nextGlow;
    visualWarmth = nextWarmth;
    return changed;
  }

  function ensureCoreStyles(ctx) {
    if (styleCtx === ctx && styleWarmth === visualWarmth) return;
    styleCtx = ctx;
    styleWarmth = visualWarmth;
    const warmth = visualWarmth;

    coreGradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 0.62);
    coreGradient.addColorStop(0, rgba(warmRgb([255, 232, 196], warmth), 0.62));
    coreGradient.addColorStop(0.16, rgba(warmRgb(COLORS.warm, warmth), 0.7));
    coreGradient.addColorStop(0.36, rgba(warmRgb(COLORS.amber, warmth), 0.66));
    coreGradient.addColorStop(0.56, rgba(warmRgb([255, 156, 126], warmth), 0.36));
    coreGradient.addColorStop(0.76, rgba(COLORS.blue, 0.08));
    coreGradient.addColorStop(1, rgba(COLORS.blue, 0));

    coreHotGradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 0.28);
    coreHotGradient.addColorStop(0, rgba(warmRgb([255, 240, 212], warmth), 0.8));
    coreHotGradient.addColorStop(0.32, rgba(warmRgb(COLORS.warm, warmth), 0.66));
    coreHotGradient.addColorStop(0.66, rgba(warmRgb(COLORS.amber, warmth), 0.36));
    coreHotGradient.addColorStop(1, rgba(COLORS.amber, 0));
  }

  /* -------------------------- Construction -------------------------- */

  function buildOrbiters(layout, quality) {
    const rng = createRng(0x5fa4e5);
    const areaFactor = quality?.areaFactor ?? 1;
    orbiters = [];

    const addOrbiter = (anchorIndex, kind) => {
      const anchor = layout.anchors[anchorIndex];
      const small = anchorIndex === 1;
      const tint = pickFrom(rng, ['white', 'white', 'ice', 'ice', 'blue', 'lavender']);
      const tintName = kind === 'flake' ? pickFrom(rng, ['white', 'ice', 'ice', 'blue']) : tint;
      const variant = rng() < 0.36 ? 1 : 0;

      let sprite;
      let size;
      if (kind === 'flake') {
        sprite = snowflakeSprite(variant, tintName);
        size = (15 + rng() * 8) * layout.unit;
      } else if (kind === 'star') {
        sprite = starSprite(tintName);
        size = (12.5 + rng() * 8) * layout.unit;
      } else {
        sprite = dotSprite(tintName);
        size = (4.2 + rng() * 5.2) * layout.unit;
      }

      orbiters.push({
        anchorIndex,
        kind,
        sprite,
        spriteKind: kind === 'flake' ? 'flake' : kind === 'star' ? 'star' : 'dot',
        spriteTint: kind === 'flake' ? tintName : tint,
        spriteVariant: variant,
        orbit: (small ? 1.22 : 1.12) + rng() * 0.64,
        flatten: 0.42 + rng() * 0.36,
        tilt: (rng() - 0.5) * 0.95,
        angle: rng() * TAU,
        speed: (0.1 + rng() * 0.2) * (rng() < 0.28 ? -1 : 1) * (small ? 1.15 : 1),
        phase: rng() * TAU,
        wobble: 0.018 + rng() * 0.038,
        wobbleSpeed: 0.32 + rng() * 0.55,
        depth: 0.45 + rng() * 0.55,
        size,
        alpha: kind === 'flake' ? 0.72 + rng() * 0.24 : 0.56 + rng() * 0.36,
        twinkle: 0.75 + rng() * 1.7,
        spin: (rng() - 0.5) * 0.5,
      });
    };

    const primaryDust = Math.max(6, Math.round(12 * areaFactor));
    const primaryFlakes = Math.max(3, Math.round(6 * areaFactor));
    const companionDust = Math.max(4, Math.round(7 * areaFactor));
    const companionFlakes = Math.max(2, Math.round(4 * areaFactor));

    for (let i = 0; i < primaryDust; i += 1) {
      addOrbiter(0, rng() < 0.36 ? 'star' : 'dot');
    }
    for (let i = 0; i < primaryFlakes; i += 1) addOrbiter(0, 'flake');
    for (let i = 0; i < companionDust; i += 1) {
      addOrbiter(1, rng() < 0.34 ? 'star' : 'dot');
    }
    for (let i = 0; i < companionFlakes; i += 1) addOrbiter(1, 'flake');
  }

  function buildAmbient(layout, quality) {
    const rng = createRng(0xa3b1e7);
    const areaFactor = quality?.areaFactor ?? 1;
    const count = Math.max(6, Math.round(12 * areaFactor));
    ambient = [];

    for (let i = 0; i < count; i += 1) {
      const anchorIndex = rng() < 0.58 ? 0 : 1;
      const roll = rng();
      const kind = roll < 0.3 ? 'flake' : roll < 0.58 ? 'star' : 'dot';
      const tint = pickFrom(rng, ['white', 'ice', 'ice', 'blue', 'lavender']);
      let sprite;
      let size;
      let spriteTint = tint;
      let spriteVariant = 0;
      if (kind === 'flake') {
        spriteVariant = rng() < 0.36 ? 1 : 0;
        spriteTint = pickFrom(rng, ['white', 'ice', 'blue']);
        sprite = snowflakeSprite(spriteVariant, spriteTint);
        size = (12 + rng() * 7) * layout.unit;
      } else if (kind === 'star') {
        sprite = starSprite(tint);
        size = (10 + rng() * 7) * layout.unit;
      } else {
        sprite = dotSprite(tint);
        size = (3.8 + rng() * 4.4) * layout.unit;
      }

      ambient.push({
        anchorIndex,
        kind,
        sprite,
        spriteKind: kind === 'flake' ? 'flake' : kind === 'star' ? 'star' : 'dot',
        spriteTint,
        spriteVariant,
        angle: rng() * TAU,
        dist: 1.5 + rng() * 1.75,
        drift: (0.012 + rng() * 0.035) * (rng() < 0.3 ? -1 : 1),
        phase: rng() * TAU,
        size,
        alpha: kind === 'flake' ? 0.6 + rng() * 0.3 : 0.42 + rng() * 0.34,
        twinkle: 0.7 + rng() * 1.5,
        spin: (rng() - 0.5) * 0.4,
      });
    }
  }

  function buildDust(layout, quality) {
    const rng = createRng(0xd057a11);
    const areaFactor = quality?.areaFactor ?? 1;
    const count = Math.round(clamp(280 * areaFactor, 140, 340));
    dust = [];

    for (let i = 0; i < count; i += 1) {
      const anchorIndex = rng() < 0.62 ? 0 : 1;
      const roll = rng();
      const kind = roll < 0.15 ? 'star' : roll < 0.23 ? 'flake' : 'dot';
      const tint = pickFrom(rng, [
        'white',
        'white',
        'ice',
        'ice',
        'ice',
        'blue',
        'blue',
        'cyan',
        'lavender',
        'rose',
        'amber',
      ]);
      let sprite;
      let size;
      let spriteTint = tint;
      let spriteVariant = 0;
      if (kind === 'flake') {
        spriteVariant = rng() < 0.35 ? 1 : 0;
        spriteTint = pickFrom(rng, ['white', 'ice', 'blue']);
        sprite = snowflakeSprite(spriteVariant, spriteTint);
        size = (11 + rng() * 6) * layout.unit;
      } else if (kind === 'star') {
        spriteTint = pickFrom(rng, ['white', 'white', 'ice', 'rose']);
        sprite = starSprite(spriteTint);
        size = (12 + rng() * 8) * layout.unit;
      } else {
        sprite = dotSprite(tint);
        size = (4.2 + Math.pow(rng(), 1.5) * 6.2) * layout.unit;
      }

      dust.push({
        anchorIndex,
        kind,
        sprite,
        spriteKind: kind === 'flake' ? 'flake' : kind === 'star' ? 'star' : 'dot',
        spriteTint,
        spriteVariant,
        front: rng() < 0.24,
        startAngle: rng() * TAU,
        startDist: 1.85 + rng() * 2.45,
        targetAngle: rng() * TAU,
        targetDist: Math.sqrt(rng()) * 0.62,
        turns: (0.55 + rng() * 0.95) * (rng() < 0.18 ? -1 : 1),
        start: SHARDS.condenseStart + rng() * 0.5,
        dur: 1.25 + rng() * 0.55,
        phase: rng() * TAU,
        twinkleSpeed: 0.8 + rng() * 1.8,
        size,
        alpha: 0.55 + rng() * 0.4,
        spin: (rng() - 0.5) * 0.6,
      });
    }
  }

  function resize(nextWidth, nextHeight, quality) {
    width = nextWidth;
    height = nextHeight;
    const layout = buildLayout(width, height);
    anchors = layout.anchors;
    unit = layout.unit;
    buildOrbiters(layout, quality);
    buildAmbient(layout, quality);
    buildDust(layout, quality);
  }

  /* ---------------------------- Poses ------------------------------- */

  function revealOf(anchor, state) {
    return anchor.id === 'primary' ? state.revealLarge : state.revealSmall;
  }

  /** Shared floating center for a crystal (and its orbiting dust). */
  function centerOf(anchor, time, pointerX, pointerY, drift, out) {
    const r = anchor.radius;
    const swayX =
      Math.sin(time * 0.42 + anchor.phase) * 0.024 +
      Math.sin(time * 0.23 + anchor.phase * 1.7) * 0.012;
    const swayY =
      Math.sin(time * 0.55 + anchor.phase) * anchor.bobAmp +
      Math.cos(time * 0.31 + anchor.phase * 0.6) * anchor.bobAmp * 0.35;

    out.x = anchor.x + swayX * r * drift + pointerX * r * 0.035 * anchor.depth;
    out.y = anchor.y + swayY * r * drift + pointerY * r * 0.028 * anchor.depth;
    return out;
  }

  function cursorBoost(cursor, cx, cy, radius) {
    if (!cursor || cursor.power <= 0.01) return 0;
    const dx = cursor.x - cx;
    const dy = cursor.y - cy;
    const reach = radius * 2.5 + (cursor.reach || 0);
    const falloff = 1 - Math.min(1, Math.hypot(dx, dy) / reach);
    return falloff * falloff * cursor.power * 0.16;
  }

  /* ------------------------- Crystal drawing ------------------------ */

  function drawShard(ctx, spec, time, local, hair, alphaMul = 1) {
    const geom = GEOMETRIES[spec.geo];
    const verts = geom.verts;
    const yaw = spec.yaw + time * spec.yawSpeed;
    const pitch =
      spec.pitch + Math.sin(time * spec.pitchSpeed + spec.phase) * spec.pitchAmp;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);
    const cosR = Math.cos(spec.rotZ);
    const sinR = Math.sin(spec.rotZ);
    const scale = spec.scale;
    const stretch = spec.stretchX;

    for (let i = 0; i < VERTEX_COUNT; i += 1) {
      const x = verts[i * 3];
      const y = verts[i * 3 + 1];
      const z = verts[i * 3 + 2];
      const x1 = x * cosY + z * sinY;
      const z1 = -x * sinY + z * cosY;
      const y2 = y * cosP - z1 * sinP;
      const z2 = y * sinP + z1 * cosP;
      const xs = x1 * stretch * scale;
      const ys = y2 * scale;
      scratchX[i] = xs * cosR - ys * sinR + spec.ox;
      scratchY[i] = xs * sinR + ys * cosR + spec.oy;
      scratchZ[i] = z2 * scale;
    }

    const faces = geom.faces;
    for (let f = 0; f < FACE_COUNT; f += 1) {
      const face = faces[f];
      faceDepth[f] =
        (scratchZ[face.a] + scratchZ[face.b] + scratchZ[face.c]) / 3;
      faceOrder[f] = f;
    }

    /* Insertion sort back-to-front; 24 items, no comparator allocations. */
    for (let i = 1; i < FACE_COUNT; i += 1) {
      const index = faceOrder[i];
      const depth = faceDepth[index];
      let j = i - 1;
      while (j >= 0 && faceDepth[faceOrder[j]] > depth) {
        faceOrder[j + 1] = faceOrder[j];
        j -= 1;
      }
      faceOrder[j + 1] = index;
    }

    const rampSet = rampsForFilter(activeBake);
    const ramp = rampSet.facets[spec.tint];
    for (let pass = 0; pass < FACE_COUNT; pass += 1) {
      const face = faces[faceOrder[pass]];
      const fLocal = clamp((local - face.delay) / (1 - face.delay), 0, 1);
      const fa = smoothstep(0.02, 0.58, fLocal);
      if (fa <= 0.003) continue;

      const a = face.a;
      const b = face.b;
      const c = face.c;
      const ax = scratchX[a];
      const ay = scratchY[a];
      const bx = scratchX[b];
      const by = scratchY[b];
      const cx = scratchX[c];
      const cy = scratchY[c];

      const ux = bx - ax;
      const uy = by - ay;
      const uz = scratchZ[b] - scratchZ[a];
      const vx = cx - ax;
      const vy = cy - ay;
      const vz = scratchZ[c] - scratchZ[a];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const invLen = 1 / (Math.hypot(nx, ny, nz) || 1);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const front = nz > 0;
      const dot = nx * LIGHT_X + ny * LIGHT_Y + nz * LIGHT_Z;
      const bright = front
        ? clamp(0.24 + 0.82 * Math.max(0, dot), 0, 1)
        : clamp(0.14 + 0.32 * Math.abs(dot), 0, 1);

      const hueShift = face.hue > 0.72 ? 2 : face.hue < 0.22 ? -2 : 0;
      const level = clamp(Math.floor(bright * 16) + hueShift, 0, 15);

      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.lineTo(cx, cy);
      ctx.closePath();

      const shardAlpha = spec.alpha * alphaMul;
      if (front) {
        ctx.globalAlpha = fa * shardAlpha;
        ctx.fillStyle = ramp.fill[level];
        ctx.fill();

        ctx.lineWidth = hair * 1.05;
        ctx.strokeStyle = ramp.edge[level];
        ctx.globalAlpha = fa * shardAlpha * 0.94;
        ctx.stroke();

        if (nz > 0.18 && bright > 0.52) {
          ctx.globalCompositeOperation = 'lighter';
          ctx.lineWidth = hair * 3.7;
          ctx.strokeStyle = ramp.glow[level];
          ctx.globalAlpha = fa * shardAlpha * 0.62;
          ctx.stroke();
          ctx.globalCompositeOperation = 'source-over';
        }
      } else {
        ctx.globalAlpha = fa * shardAlpha * 0.68;
        ctx.fillStyle = rampSet.backFill[level];
        ctx.fill();

        ctx.lineWidth = hair * 0.8;
        ctx.strokeStyle = rampSet.backEdge[level];
        ctx.globalAlpha = fa * shardAlpha * 0.62;
        ctx.stroke();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  /**
   * Paints one crystal anchored at the current origin, in crystal-radius
   * units. Shared by the Milestone 6 floating crystals and the Milestone 7
   * formation hand-off; `opts.alpha` and `opts.tilt` let the formation scale,
   * fade and orient the same approved geometry.
   */
  function paintCrystalBody(ctx, anchor, time, opts) {
    const r = anchor.radius;
    const reveal = opts.reveal;
    const drift = opts.drift;
    const hair = opts.hair;
    const boost = opts.boost;
    const alpha = opts.alpha;
    /* Stage 7: optional reactive profile; zeros leave rendering unchanged. */
    const reactive = opts.reactive || null;
    const rOn = Boolean(reactive && reactive.active);
    const rBass = rOn ? reactive.bass : 0;
    const rMid = rOn ? reactive.mid : 0;
    const rHigh = rOn ? reactive.high : 0;
    const rSparkle = rOn ? reactive.sparkle : 0;
    const rIntensity = rOn ? reactive.intensity : 0;
    const rampSet = rampsForFilter(activeBake);
    const facetLift = 1 + 0.19 * rMid + 0.11 * rIntensity + 0.055 * rBass;
    const glowLift =
      (1 + 0.36 * rMid + 0.27 * rBass + 0.23 * rIntensity) * visualGlow;

    ctx.save();
    ctx.translate(0, opts.rise);
    ctx.rotate(opts.tilt);
    ctx.scale(r * opts.scale, r * opts.scale);

    const easeReveal = easeOutCubic(reveal);
    const coreAppear = smoothstep(0.12, 0.88, reveal);
    const pulse = 0.88 + 0.12 * Math.sin(time * 1.35 + anchor.phase);
    const flash = Math.sin(Math.PI * clamp((reveal - 0.82) / 0.18, 0, 1));
    const coreScale =
      (0.8 + 0.2 * easeReveal) *
      (1 + 0.045 * Math.sin(time * 1.1 + anchor.phase * 1.3));

    /* Warm glow beneath the translucent facets, so facet lines stay crisp. */
    if (coreAppear > 0.004) {
      ctx.save();
      ctx.translate(anchor.coreOffsetX, anchor.coreOffsetY);
      ctx.scale(coreScale, coreScale);
      ctx.globalCompositeOperation = 'lighter';
      if (activeBake) ctx.filter = activeBake;

      ctx.globalAlpha =
        clamp(
          coreAppear * (0.56 + 0.1 * pulse + 0.12 * flash + boost * 0.7) * glowLift,
          0,
          1,
        ) * alpha;
      ctx.fillStyle = coreGradient;
      ctx.beginPath();
      ctx.arc(0, 0, 0.62, 0, TAU);
      ctx.fill();

      ctx.globalAlpha =
        clamp(
          coreAppear * (0.4 + 0.1 * pulse + 0.12 * flash + boost * 0.5) * glowLift,
          0,
          1,
        ) * alpha;
      ctx.fillStyle = coreHotGradient;
      ctx.beginPath();
      ctx.arc(0, 0, 0.28, 0, TAU);
      ctx.fill();
      if (activeBake) ctx.filter = 'none';
      ctx.restore();
    }

    const shards = anchor.id === 'primary' ? LARGE_SHARDS : SMALL_SHARDS;
    for (let i = 0; i < shards.length; i += 1) {
      const spec = shards[i];
      const local = clamp((reveal - spec.delay) / (1 - spec.delay), 0, 1);
      if (local <= 0.002) continue;
      drawShard(ctx, spec, time, local, hair, alpha * facetLift);
    }

    /*
     * Interior refraction slivers: slender translucent planes that drift
     * across the main shard independently of the orbiting dust.
     */
    const innerAppear = smoothstep(0.5, 1, reveal);
    if (innerAppear > 0.004) {
      const shimmer = 0.5 + 0.5 * Math.sin(time * 0.9 + anchor.phase);
      ctx.save();
      ctx.globalCompositeOperation = 'screen';

      const sliverLift = 1 + 0.56 * rMid + 0.25 * rHigh + 0.17 * rIntensity;
      ctx.globalAlpha = Math.min(1, innerAppear * (0.13 + 0.09 * shimmer) * alpha * sliverLift);
      ctx.fillStyle = rampSet.sliverWhite;
      ctx.beginPath();
      ctx.moveTo(-0.02, -0.7);
      ctx.lineTo(-0.19, -0.27);
      ctx.lineTo(-0.1, -0.2);
      ctx.lineTo(0.06, -0.58);
      ctx.closePath();
      ctx.fill();

      ctx.globalAlpha = Math.min(
        1,
        innerAppear * (0.09 + 0.08 * (1 - shimmer)) * alpha * sliverLift,
      );
      ctx.fillStyle = rampSet.sliverCyan;
      ctx.beginPath();
      ctx.moveTo(0.1, 0.3);
      ctx.lineTo(0.24, 0.05);
      ctx.lineTo(0.3, 0.14);
      ctx.lineTo(0.15, 0.4);
      ctx.closePath();
      ctx.fill();

      ctx.globalAlpha = Math.min(
        1,
        innerAppear *
          (0.08 + 0.07 * shimmer) *
          (anchor.id === 'primary' ? 1 : 0.7) *
          alpha *
          sliverLift,
      );
      ctx.fillStyle = rampSet.sliverLavender;
      ctx.beginPath();
      ctx.moveTo(-0.36, -0.04);
      ctx.lineTo(-0.12, -0.22);
      ctx.lineTo(-0.04, -0.1);
      ctx.lineTo(-0.26, 0.1);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    /* Contained ember over the facets + small warm seed silhouette. */
    if (coreAppear > 0.004) {
      ctx.save();
      ctx.translate(anchor.coreOffsetX, anchor.coreOffsetY);
      ctx.scale(coreScale * 0.72, coreScale * 0.72);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha =
        clamp(
          coreAppear * (0.2 + 0.1 * pulse + 0.1 * flash + boost * 0.35),
          0,
          1,
        ) * alpha;
      if (activeBake) ctx.filter = activeBake;
      ctx.fillStyle = coreHotGradient;
      ctx.beginPath();
      ctx.arc(0, 0, 0.28, 0, TAU);
      ctx.fill();
      if (activeBake) ctx.filter = 'none';
      ctx.restore();

      ctx.save();
      ctx.translate(anchor.coreOffsetX, anchor.coreOffsetY);
      ctx.scale(coreScale * 1.02, coreScale * 1.02);
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = coreAppear * (0.72 + 0.18 * pulse) * alpha;
      ctx.fillStyle = rampSet.seedFill;
      ctx.beginPath();
      ctx.moveTo(0, -0.22);
      ctx.lineTo(0.095, 0.01);
      ctx.lineTo(0, 0.26);
      ctx.lineTo(-0.095, 0.01);
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = hair * 1.2;
      ctx.strokeStyle = rampSet.seedRim;
      ctx.stroke();
      ctx.restore();
    }

    /* Frosted apex glint, pulsing gently as the crystal turns. */
    const glintAppear = smoothstep(0.72, 1, reveal);
    if (glintAppear > 0.004) {
      const baseGlint = Math.pow(
        0.5 + 0.5 * Math.sin(time * 1.15 + anchor.phase * 2.1),
        2,
      );
      /* High-band highlight: a second gentle harmonic deepens the existing
         glint rather than firing random flashes. */
      const glint = Math.min(
        1,
        baseGlint * (1 + 0.51 * rSparkle + 0.23 * rHigh) +
          0.25 * rHigh * (0.5 + 0.5 * Math.sin(time * 2.05 + anchor.phase * 3.1)),
      );
      const gx = anchor.id === 'primary' ? -0.19 : 0.16;
      const gy = anchor.id === 'primary' ? -0.56 : -0.34;
      const gs =
        (anchor.id === 'primary' ? 0.42 : 0.34) *
        (0.82 + 0.3 * glint) *
        (1 + 0.18 * rSparkle + 0.08 * rHigh);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = Math.min(
        1,
        glintAppear *
          (0.3 + 0.5 * glint) *
          alpha *
          (1 + 0.34 * rSparkle + 0.21 * rIntensity),
      );
      ctx.drawImage(starSprite('white', activeBake), gx - gs / 2, gy - gs / 2, gs, gs);
      ctx.restore();
    }

    ctx.restore();
  }

  function crystalTiltOf(anchor, time, pointerX, drift) {
    return (
      (Math.sin(time * 0.33 + anchor.phase * 0.8) * 0.075 +
        Math.sin(time * 0.17 + anchor.phase) * 0.03) *
        (0.35 + 0.65 * drift) +
      pointerX * 0.045 * anchor.depth
    );
  }

  function crystalBreathOf(anchor, time, drift, reveal = 1) {
    const easeReveal = easeOutCubic(reveal);
    return (
      (0.84 + 0.16 * easeReveal) *
      (1 + 0.012 * Math.sin(time * 0.6 + anchor.phase) * drift)
    );
  }

  function drawCrystal(
    ctx,
    anchor,
    reveal,
    time,
    pointerX,
    pointerY,
    drift,
    hair,
    boost,
    reactive = null,
  ) {
    const r = anchor.radius;
    centerOf(anchor, time, pointerX, pointerY, drift, SCREEN_CENTER);

    const easeReveal = easeOutCubic(reveal);
    const reactiveOn = Boolean(reactive && reactive.active);
    const scale =
      crystalBreathOf(anchor, time, drift, reveal) *
      (reactiveOn
        ? 1 + 0.016 * reactive.bass + 0.012 * reactive.pulse + 0.01 * reactive.intensity
        : 1);
    const tilt =
      crystalTiltOf(anchor, time, pointerX, drift) +
      (reactiveOn ? reactive.bass * 0.012 + reactive.pulse * 0.008 : 0);

    ctx.save();
    ctx.translate(SCREEN_CENTER.x, SCREEN_CENTER.y);
    paintCrystalBody(ctx, anchor, time, {
      reveal,
      drift,
      hair,
      boost,
      alpha: 1,
      rise: (1 - easeReveal) * r * 0.11,
      tilt,
      scale,
      reactive,
    });
    ctx.restore();
  }

  /* --------------------------- Orbiters ----------------------------- */

  function drawOrbiterSprite(ctx, kind, sprite, x, y, size, alpha, rotation) {
    ctx.globalAlpha = alpha;
    if (kind === 'flake') {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rotation);
      ctx.drawImage(sprite, -size / 2, -size / 2, size, size);
      ctx.restore();
    } else {
      ctx.drawImage(sprite, x - size / 2, y - size / 2, size, size);
    }
  }

  function drawOrbiters(ctx, wantFront, time, state, pointerX, pointerY) {
    for (let i = 0; i < orbiters.length; i += 1) {
      const o = orbiters[i];
      const anchor = anchors[o.anchorIndex];
      const reveal = revealOf(anchor, state);
      const fade = smoothstep(0.58, 1, reveal);
      if (fade <= 0.002) continue;

      centerOf(anchor, time, pointerX, pointerY, state.drift, SCREEN_CENTER);
      const angle = o.angle + time * o.speed;
      const depth =
        Math.sin(angle) * o.depth + Math.cos(angle + o.phase) * 0.18;
      const isFront = depth > 0;
      if (wantFront !== isFront) continue;

      const orbit =
        (o.orbit + Math.sin(time * o.wobbleSpeed + o.phase) * o.wobble) *
        anchor.radius;
      const ox = Math.cos(angle) * orbit;
      const oy = Math.sin(angle) * orbit * o.flatten;
      const cosT = Math.cos(o.tilt);
      const sinT = Math.sin(o.tilt);
      const x = SCREEN_CENTER.x + ox * cosT - oy * sinT;
      const y =
        SCREEN_CENTER.y +
        ox * sinT +
        oy * cosT +
        Math.sin(time * 0.35 + o.phase) * anchor.radius * 0.03;

      const wave = 0.5 + 0.5 * Math.sin(time * o.twinkle + o.phase);
      const twinkle =
        o.kind === 'flake' ? 0.78 + 0.22 * wave : 0.55 + 0.45 * Math.pow(wave, 1.4);
      const perspective = 0.84 + 0.2 * clamp(depth, -1, 1) * 0.5 + 0.1;
      const size =
        o.size *
        perspective *
        (o.kind === 'flake' ? 1 + 0.06 * Math.sin(time * 0.9 + o.phase) : 0.92 + 0.12 * twinkle);

      drawOrbiterSprite(
        ctx,
        o.kind,
        resolveParticleSprite(o),
        x,
        y,
        size,
        o.alpha * fade * twinkle,
        o.spin + time * 0.12,
      );
    }
  }

  function drawAmbient(ctx, wantFront, time, state, pointerX, pointerY) {
    const fade = smoothstep(0.12, 0.72, state.condense);
    if (fade <= 0.002) return;

    for (let i = 0; i < ambient.length; i += 1) {
      const o = ambient[i];
      const anchor = anchors[o.anchorIndex];
      const depth = Math.sin(o.angle * 1.35 + o.phase);
      if (wantFront !== depth > 0) continue;

      centerOf(anchor, time, pointerX, pointerY, state.drift, SCREEN_CENTER);
      const angle = o.angle + time * o.drift;
      const orbit = o.dist * anchor.radius;
      const x = SCREEN_CENTER.x + Math.cos(angle) * orbit;
      const y =
        SCREEN_CENTER.y +
        Math.sin(angle) * orbit * 0.82 +
        Math.sin(time * 0.27 + o.phase) * anchor.radius * 0.06;

      const wave = 0.5 + 0.5 * Math.sin(time * o.twinkle + o.phase);
      const twinkle = 0.48 + 0.52 * Math.pow(wave, 1.5);
      const size = o.size * (0.9 + 0.14 * twinkle);

      drawOrbiterSprite(
        ctx,
        o.kind,
        resolveParticleSprite(o),
        x,
        y,
        size,
        o.alpha * fade * twinkle,
        o.spin + time * 0.08,
      );
    }
  }

  /* ---------------------- Formation hand-off ------------------------ */

  function findAnchorIndex(id) {
    for (let i = 0; i < anchors.length; i += 1) {
      if (anchors[i].id === id) return i;
    }
    return -1;
  }

  /**
   * The Milestone 6 clusters can be re-rendered at any caller-supplied center,
   * scale and opacity once the formation sequence takes over. At scale 1 and
   * alpha 1 around the hand-off centers these methods reproduce the settled
   * floating composition, so Milestone 7 can move the crystals without a seam.
   */
  function drawFormationHalo(ctx, anchor, time, x, y, scale, alpha, coreBoost, reactive = null) {
    const r = anchor.radius * scale;
    if (r <= 0.5) return;
    const rOn = Boolean(reactive && reactive.active);
    const haloLift =
      (rOn
        ? 1 + 0.42 * reactive.intensity + 0.28 * reactive.mid + 0.16 * reactive.bass
        : 1) * visualGlow;
    const haloSize = 1 + (rOn ? 0.05 * reactive.bass + 0.03 * reactive.pulse : 0);
    const pulse = 0.86 + 0.14 * Math.sin(time * 1.15 + anchor.phase);
    const iceSize = r * 3.25 * haloSize;
    ctx.globalAlpha = clamp(
      alpha * (0.13 + 0.07 * pulse + 0.1 * coreBoost) * haloLift,
      0,
      1,
    );
    ctx.drawImage(glowSprite('ice', activeBake), x - iceSize / 2, y - iceSize / 2, iceSize, iceSize);
    const warmSize = r * 1.95 * haloSize;
    ctx.globalAlpha = clamp(
      alpha * (0.085 * pulse + 0.085 * coreBoost) * haloLift,
      0,
      1,
    );
    ctx.drawImage(glowSprite('warm', activeBake), x - warmSize / 2, y - warmSize / 2, warmSize, warmSize);
  }

  function drawFormationOrbiters(ctx, index, wantFront, time, cx, cy, scale, alpha) {
    const anchor = anchors[index];
    const r = anchor.radius * scale;
    if (r <= 1) return;
    for (let i = 0; i < orbiters.length; i += 1) {
      const o = orbiters[i];
      if (o.anchorIndex !== index) continue;
      const angle = o.angle + time * o.speed;
      const depth = Math.sin(angle) * o.depth + Math.cos(angle + o.phase) * 0.18;
      const isFront = depth > 0;
      if (wantFront !== isFront) continue;

      const orbit = (o.orbit + Math.sin(time * o.wobbleSpeed + o.phase) * o.wobble) * r;
      const ox = Math.cos(angle) * orbit;
      const oy = Math.sin(angle) * orbit * o.flatten;
      const cosT = Math.cos(o.tilt);
      const sinT = Math.sin(o.tilt);
      const x = cx + ox * cosT - oy * sinT;
      const y = cy + ox * sinT + oy * cosT + Math.sin(time * 0.35 + o.phase) * r * 0.03;

      const wave = 0.5 + 0.5 * Math.sin(time * o.twinkle + o.phase);
      const twinkle = o.kind === 'flake' ? 0.78 + 0.22 * wave : 0.55 + 0.45 * Math.pow(wave, 1.4);
      const perspective = 0.84 + 0.2 * clamp(depth, -1, 1) * 0.5 + 0.1;
      const size =
        o.size *
        scale *
        perspective *
        (o.kind === 'flake' ? 1 + 0.06 * Math.sin(time * 0.9 + o.phase) : 0.92 + 0.12 * twinkle);

      drawOrbiterSprite(
        ctx,
        o.kind,
        resolveParticleSprite(o),
        x,
        y,
        size,
        o.alpha * alpha * twinkle,
        o.spin + time * 0.12,
      );
    }
  }

  function drawFormationAmbient(ctx, index, wantFront, time, cx, cy, scale, alpha) {
    const anchor = anchors[index];
    const r = anchor.radius * scale;
    if (r <= 1) return;
    for (let i = 0; i < ambient.length; i += 1) {
      const o = ambient[i];
      if (o.anchorIndex !== index) continue;
      const depth = Math.sin(o.angle * 1.35 + o.phase);
      if (wantFront !== depth > 0) continue;

      const angle = o.angle + time * o.drift;
      const orbit = o.dist * r;
      const x = cx + Math.cos(angle) * orbit;
      const y =
        cy +
        Math.sin(angle) * orbit * 0.82 +
        Math.sin(time * 0.27 + o.phase) * r * 0.06;

      const wave = 0.5 + 0.5 * Math.sin(time * o.twinkle + o.phase);
      const twinkle = 0.48 + 0.52 * Math.pow(wave, 1.5);
      const size = o.size * scale * (0.9 + 0.14 * twinkle);

      drawOrbiterSprite(
        ctx,
        o.kind,
        resolveParticleSprite(o),
        x,
        y,
        size,
        o.alpha * alpha * twinkle,
        o.spin + time * 0.08,
      );
    }
  }

  function drawFormationBack(ctx, time, id, options = {}) {
    const index = findAnchorIndex(id);
    if (index < 0) return;
    const alpha = options.alpha ?? 1;
    if (alpha <= 0.002) return;
    const anchor = anchors[index];
    const x = options.x ?? anchor.x;
    const y = options.y ?? anchor.y;
    const scale = options.scale ?? 1;
    const coreBoost = options.coreBoost ?? 0;

    activeBake = isSceneBakeEnabled() ? getBakeFilters().flower : '';
    ctx.save();
    if (activeBake) ctx.filter = 'none';
    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    drawFormationHalo(ctx, anchor, time, x, y, scale, alpha, coreBoost, options.reactive || null);
    if (options.orbiters !== false) {
      drawFormationOrbiters(ctx, index, false, time, x, y, scale, alpha);
      drawFormationAmbient(ctx, index, false, time, x, y, scale, alpha);
    }
    ctx.restore();
    activeBake = '';
  }

  function drawFormationFront(ctx, time, id, options = {}) {
    const index = findAnchorIndex(id);
    if (index < 0) return;
    const alpha = options.alpha ?? 1;
    if (alpha <= 0.002) return;
    const anchor = anchors[index];
    const x = options.x ?? anchor.x;
    const y = options.y ?? anchor.y;
    const scale = options.scale ?? 1;
    const rotation = options.rotation ?? 0;
    const coreBoost = options.coreBoost ?? 0;
    const hair = clamp(0.95 / Math.max(24, anchor.radius * scale), 0.0052, 0.012);

    activeBake = isSceneBakeEnabled() ? getBakeFilters().flower : '';
    ctx.save();
    if (activeBake) ctx.filter = 'none';
    ctx.globalCompositeOperation = 'source-over';
    ctx.translate(x, y);
    paintCrystalBody(ctx, anchor, time, {
      reveal: 1,
      drift: 0,
      hair,
      boost: coreBoost,
      alpha,
      rise: 0,
      tilt: rotation,
      scale,
      reactive: options.reactive || null,
    });
    ctx.restore();

    if (options.orbiters !== false) {
      ctx.save();
      if (activeBake) ctx.filter = 'none';
      ctx.globalCompositeOperation = 'lighter';
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      drawFormationOrbiters(ctx, index, true, time, x, y, scale, alpha);
      drawFormationAmbient(ctx, index, true, time, x, y, scale, alpha);
      ctx.restore();
    }
    activeBake = '';
  }

  /* ------------------------ Gathering star-dust --------------------- */

  function drawDust(ctx, wantFront, time, state, pointerX, pointerY) {
    if (time < SHARDS.condenseStart || time > SHARDS.largeAt + 0.5) return;

    for (let i = 0; i < dust.length; i += 1) {
      const p = dust[i];
      if (wantFront !== p.front) continue;

      const u = (time - p.start) / p.dur;
      if (u <= 0 || u >= 1) continue;

      const fade = smoothstep(0, 0.14, u) * (1 - smoothstep(0.76, 1, u));
      if (fade <= 0.003) continue;

      const anchor = anchors[p.anchorIndex];
      centerOf(anchor, time, pointerX, pointerY, state.drift, SCREEN_CENTER);
      const e = easeInOutCubic(u);
      const radius = (p.startDist + (p.targetDist - p.startDist) * e) * anchor.radius;
      const angle = p.startAngle + p.turns * TAU * e;
      const x = SCREEN_CENTER.x + Math.cos(angle) * radius;
      const y =
        SCREEN_CENTER.y +
        Math.sin(angle) * radius * 0.9 +
        Math.sin(time * 0.6 + p.phase) * 2 * unit * (1 - u);

      const wave = 0.5 + 0.5 * Math.sin(time * p.twinkleSpeed + p.phase);
      const twinkle = 0.62 + 0.38 * Math.pow(wave, 1.4);
      const size = p.size * (1 - 0.34 * e) * (p.kind === 'dot' ? 0.9 + 0.15 * twinkle : 1);

      drawOrbiterSprite(
        ctx,
        p.kind,
        resolveParticleSprite(p),
        x,
        y,
        size,
        p.alpha * fade * twinkle,
        p.spin + time * 0.4,
      );
    }
  }

  /* --------------------------- Layers ------------------------------- */

  function drawBack(
    ctx,
    time,
    pointerX = 0,
    pointerY = 0,
    _cursor = null,
    reduceMotion = false,
    reactive = null,
  ) {
    if (!anchors.length) return;
    const t = reduceMotion ? SHARDS.settleAt : Math.max(0, time);
    if (t < SHARDS.returnStart) return;

    const px = reduceMotion ? 0 : clamp(pointerX, -1, 1);
    const py = reduceMotion ? 0 : clamp(pointerY, -1, 1);
    const state = evaluate(t);
    const rOn = Boolean(reactive && reactive.active);
    const haloBase =
      (rOn
        ? 1 + 0.47 * reactive.intensity + 0.32 * reactive.mid + 0.18 * reactive.bass
        : 1) * visualGlow;

    activeBake = isSceneBakeEnabled() ? getBakeFilters().flower : '';
    ctx.save();
    if (activeBake) ctx.filter = 'none';
    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    /* Soft cool + warm halos sit behind the crystals and their orbiters. */
    for (let i = 0; i < anchors.length; i += 1) {
      const anchor = anchors[i];
      const reveal = revealOf(anchor, state);
      const appear = smoothstep(0.05, 0.72, reveal);
      if (appear <= 0.002) continue;

      centerOf(anchor, t, px, py, state.drift, SCREEN_CENTER);
      const pulse = 0.86 + 0.14 * Math.sin(t * 1.15 + anchor.phase);
      const flash = Math.sin(Math.PI * clamp((reveal - 0.8) / 0.2, 0, 1));
      const r = anchor.radius;

      const iceSize = r * 3.25 * (rOn ? 1 + 0.058 * reactive.bass + 0.035 * reactive.pulse : 1);
      ctx.globalAlpha = clamp(
        appear * (0.13 + 0.07 * pulse + 0.13 * flash) * haloBase,
        0,
        1,
      );
      ctx.drawImage(
        glowSprite('ice', activeBake),
        SCREEN_CENTER.x - iceSize / 2,
        SCREEN_CENTER.y - iceSize / 2,
        iceSize,
        iceSize,
      );

      const warmSize = r * 1.95;
      ctx.globalAlpha = clamp(
        appear * (0.085 * pulse + 0.085 * flash) * haloBase,
        0,
        1,
      );
      ctx.drawImage(
        glowSprite('warm', activeBake),
        SCREEN_CENTER.x - warmSize / 2,
        SCREEN_CENTER.y - warmSize / 2,
        warmSize,
        warmSize,
      );
    }

    drawDust(ctx, false, t, state, px, py);
    drawOrbiters(ctx, false, t, state, px, py);
    drawAmbient(ctx, false, t, state, px, py);
    ctx.restore();
    activeBake = '';
  }

  function drawFront(
    ctx,
    time,
    pointerX = 0,
    pointerY = 0,
    cursor = null,
    reduceMotion = false,
    reactive = null,
  ) {
    if (!anchors.length) return;
    const t = reduceMotion ? SHARDS.settleAt : Math.max(0, time);
    if (t < SHARDS.returnStart) return;

    const px = reduceMotion ? 0 : clamp(pointerX, -1, 1);
    const py = reduceMotion ? 0 : clamp(pointerY, -1, 1);
    const state = evaluate(t);
    ensureCoreStyles(ctx);
    activeBake = isSceneBakeEnabled() ? getBakeFilters().flower : '';

    for (let i = 0; i < anchors.length; i += 1) {
      const anchor = anchors[i];
      const reveal = revealOf(anchor, state);
      if (reveal <= 0.001) continue;

      centerOf(anchor, t, px, py, state.drift, SCREEN_CENTER);
      const boost = reduceMotion ? 0 : cursorBoost(cursor, SCREEN_CENTER.x, SCREEN_CENTER.y, anchor.radius);
      const hair = clamp(0.95 / anchor.radius, 0.0052, 0.012);

      ctx.save();
      if (activeBake) ctx.filter = 'none';
      ctx.globalCompositeOperation = 'source-over';
      drawCrystal(ctx, anchor, reveal, t, px, py, state.drift, hair, boost, reactive);
      ctx.restore();
    }

    const rOn = Boolean(reactive && reactive.active);
    if (rOn && !reactive.lowDetail && reactive.sparkle > 0.02) {
      /* A few extra high-band sparkles around the crystals; deterministic
         twinkle only, never random flashing. */
      ctx.save();
      if (activeBake) ctx.filter = 'none';
      ctx.globalCompositeOperation = 'lighter';
      ctx.imageSmoothingEnabled = true;
      for (let i = 0; i < anchors.length; i += 1) {
        const anchor = anchors[i];
        const reveal = revealOf(anchor, state);
        if (reveal < 0.75) continue;
        centerOf(anchor, t, px, py, state.drift, SCREEN_CENTER);
        for (let k = 0; k < 2; k += 1) {
          const tw = 0.5 + 0.5 * Math.sin(t * (1.6 + k * 0.5) + anchor.phase + k * 2.4);
          const lift = Math.min(1, reactive.sparkle * (0.3 + 0.7 * tw));
          if (lift <= 0.03) continue;
          const angle = anchor.phase + k * 2.6 + t * 0.07;
          const orbit = anchor.radius * (0.52 + 0.1 * k);
          const sx = SCREEN_CENTER.x + Math.cos(angle) * orbit;
          const sy = SCREEN_CENTER.y + Math.sin(angle) * orbit * 0.86;
          const size = anchor.radius * (0.068 + 0.04 * tw + 0.022 * k);
          ctx.globalAlpha = Math.min(0.85, 0.57 * lift);
          ctx.drawImage(
            starSprite('white', activeBake),
            sx - size * 0.5,
            sy - size * 0.5,
            size,
            size,
          );
        }
      }
      ctx.restore();
    }

    ctx.save();
    if (activeBake) ctx.filter = 'none';
    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    drawDust(ctx, true, t, state, px, py);
    drawOrbiters(ctx, true, t, state, px, py);
    drawAmbient(ctx, true, t, state, px, py);
    ctx.restore();
    activeBake = '';
  }

  /* ------------------------- Public state --------------------------- */

  function revealLargeAt(t) {
    return smoothstep(SHARDS.condenseStart + 0.8, SHARDS.largeAt, t);
  }

  function revealSmallAt(t) {
    return smoothstep(SHARDS.condenseStart + 0.95, SHARDS.smallAt, t);
  }

  /**
   * Timeline hand-off for cosmic-scene: `landscapeOut` dissolves the earlier
   * layers, reveal values drive the crystals, and `handoffReady` marks the
   * stable floating composition from which Milestone 7 can begin.
   */
  function evaluate(time) {
    const t = Math.max(0, time);
    return {
      landscapeOut: smoothstep(SHARDS.returnStart, SHARDS.returnEnd, t),
      condense: smoothstep(SHARDS.condenseStart, SHARDS.largeAt, t),
      revealLarge: revealLargeAt(t),
      revealSmall: revealSmallAt(t),
      drift: smoothstep(SHARDS.largeAt - 0.55, SHARDS.settleAt, t),
      active: t >= SHARDS.returnStart,
      handoffReady: t >= SHARDS.formationStart,
    };
  }

  function getState(time) {
    const t = Math.max(0, time);
    let phase = 'landscape';
    if (t >= SHARDS.formationStart) phase = 'formation';
    else if (t >= SHARDS.settleAt) phase = 'floating';
    else if (t >= SHARDS.largeAt) phase = 'emerging';
    else if (t >= SHARDS.condenseStart) phase = 'condensing';
    else if (t >= SHARDS.returnStart) phase = 'returning';

    return {
      phase,
      returning: smoothstep(SHARDS.returnStart, SHARDS.returnEnd, t),
      condense: smoothstep(SHARDS.condenseStart, SHARDS.largeAt, t),
      float: smoothstep(SHARDS.largeAt, SHARDS.settleAt, t),
      complete: t >= SHARDS.settleAt,
      handoffReady: t >= SHARDS.formationStart,
    };
  }

  function cloneAnchor(anchor) {
    if (!anchor) return null;
    return {
      id: anchor.id,
      x: anchor.x,
      y: anchor.y,
      radius: anchor.radius,
      coreX: anchor.x + anchor.coreOffsetX * anchor.radius,
      coreY: anchor.y + anchor.coreOffsetY * anchor.radius,
      tilt: 0,
    };
  }

  /** Stable rest anchors for the future crystal formation sequence. */
  function getAnchors() {
    return anchors.map(cloneAnchor);
  }

  function getAnchor(id = 'primary') {
    return cloneAnchor(anchors.find((anchor) => anchor.id === id) ?? null);
  }

  function getHandoff(time = SHARDS.formationStart, pointerX = 0, pointerY = 0) {
    const t = Math.max(0, time);
    const px = clamp(pointerX, -1, 1);
    const py = clamp(pointerY, -1, 1);
    const state = getState(t);
    const evaluateState = evaluate(t);
    const drift = evaluateState.drift;
    const centers = anchors.map((anchor) => {
      const live = centerOf(anchor, t, px, py, drift, { x: 0, y: 0 });
      const reveal = anchor.id === 'primary' ? evaluateState.revealLarge : evaluateState.revealSmall;
      return {
        id: anchor.id,
        x: live.x,
        y: live.y,
        radius: anchor.radius,
        tilt: crystalTiltOf(anchor, t, px, drift),
        breath: crystalBreathOf(anchor, t, drift, reveal),
      };
    });
    return {
      ready: t >= SHARDS.formationStart,
      at: SHARDS.formationStart,
      anchors: getAnchors(),
      centers,
      state,
    };
  }

  return {
    resize,
    setVisualParams,
    drawBack,
    drawFront,
    drawFormationBack,
    drawFormationFront,
    evaluate,
    getState,
    getAnchors,
    getAnchor,
    getHandoff,
  };
}
