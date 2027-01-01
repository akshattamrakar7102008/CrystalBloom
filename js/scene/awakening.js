import { clamp, createRng, gaussian } from '../core/random.js?v=9';
import { COLORS, rgba } from './palette.js?v=10';
import {
  bakeCanvasFilter,
  getBakeFilters,
  gradeRgba,
  isSceneBakeEnabled,
} from './sprite-bake.js?v=3';
import { starSprite } from './sprites.js?v=12';

const TAU = Math.PI * 2;

/**
 * Milestone 5 — particle flower awakening.
 *
 * The timeline is exported so the scene can align the existing landscape
 * transition with it without duplicating magic numbers.
 */
export const AWAKENING = Object.freeze({
  gatherStart: 0.55,
  silhouetteAt: 2.95,
  foldStart: 3.72,
  budAt: 4.95,
  budDissolveStart: 5.28,
  bloomStart: 5.35,
  bloomEnd: 8.7,
  releaseFadeStart: 8.35,
  lingerEnd: 9.45,
  landscapeStart: 9.6,
});

const DUST_TINTS = [
  'white',
  'white',
  'ice',
  'ice',
  'ice',
  'ice',
  'blue',
  'blue',
  'cyan',
  'lavender',
  'rose',
];

const PETAL_STEPS = 8;

/* Two interleaved whorls, in units of the flower radius. */
const FORM_ROT = AWAKENING.silhouetteAt * 0.016;
const FLOWER_WHORLS = Object.freeze({
  outer: Object.freeze({ length: 1.04, width: 0.35, angle: FORM_ROT }),
  inner: Object.freeze({ length: 0.69, width: 0.285, angle: FORM_ROT + TAU / 16 }),
});

/* Faceted crystal bud, in units of the flower radius. */
const BUD_FACETS = Object.freeze([
  {
    pts: [
      [-0.02, 0.35],
      [-0.37, 0.0],
      [-0.215, -0.39],
      [-0.055, -0.15],
    ],
    top: [118, 182, 255],
    bottom: [34, 72, 196],
    fill: 0.35,
  },
  {
    pts: [
      [0.03, 0.35],
      [0.215, 0.21],
      [0.365, 0.0],
      [0.16, -0.32],
      [0.035, -0.1],
    ],
    top: [134, 196, 255],
    bottom: [48, 94, 228],
    fill: 0.34,
  },
  {
    pts: [
      [-0.065, 0.36],
      [-0.145, -0.11],
      [0.012, -0.74],
      [0.145, -0.16],
      [0.062, 0.36],
    ],
    top: [186, 230, 255],
    bottom: [68, 124, 246],
    fill: 0.4,
  },
]);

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

/* ------------------------------------------------------------------ */
/*  Sprites                                                            */
/* ------------------------------------------------------------------ */

const snowflakeCache = new Map();
const dustCache = new Map();
let coreGlowCanvas = null;

/**
 * Crisp star-dust mote: unlike the soft bokeh `dotSprite`, the luminous core
 * fills a clear portion of the sprite so petal rims stay legible at small sizes.
 */
function sparkDustSprite(tintName) {
  const cached = dustCache.get(tintName);
  if (cached) return cached;

  const size = 48;
  const c = size / 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const tint = COLORS[tintName] ?? COLORS.ice;

  const glow = ctx.createRadialGradient(c, c, 0, c, c, c);
  glow.addColorStop(0, rgba(COLORS.white, 1));
  glow.addColorStop(0.2, rgba(COLORS.white, 1));
  glow.addColorStop(0.3, rgba(tint, 0.96));
  glow.addColorStop(0.46, rgba(tint, 0.46));
  glow.addColorStop(0.68, rgba(tint, 0.12));
  glow.addColorStop(1, rgba(tint, 0));
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(c, c, c, 0, TAU);
  ctx.fill();

  dustCache.set(tintName, canvas);
  return canvas;
}

function snowflakeSprite(variant, tintName) {
  const key = `${variant}:${tintName}`;
  const cached = snowflakeCache.get(key);
  if (cached) return cached;

  const size = 96;
  const c = size / 2;
  const reach = 36;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const tint = COLORS[tintName] ?? COLORS.ice;

  /* Soft frost halo. */
  const halo = ctx.createRadialGradient(c, c, 0, c, c, c);
  halo.addColorStop(0, rgba(COLORS.white, 0.42));
  halo.addColorStop(0.22, rgba(tint, 0.22));
  halo.addColorStop(0.58, rgba(tint, 0.055));
  halo.addColorStop(1, rgba(tint, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(c, c, c, 0, TAU);
  ctx.fill();

  ctx.translate(c, c);
  ctx.rotate((variant * Math.PI) / 6 + 0.08);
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
      ctx.moveTo(0, -reach * 0.47);
      ctx.lineTo(reach * 0.26, -reach * 0.72);
      ctx.moveTo(0, -reach * 0.47);
      ctx.lineTo(-reach * 0.26, -reach * 0.72);
      ctx.moveTo(0, -reach * 0.74);
      ctx.lineTo(reach * 0.19, -reach * 0.92);
      ctx.moveTo(0, -reach * 0.74);
      ctx.lineTo(-reach * 0.19, -reach * 0.92);
      if (variant === 1) {
        ctx.moveTo(0, -reach * 0.26);
        ctx.lineTo(reach * 0.13, -reach * 0.4);
        ctx.moveTo(0, -reach * 0.26);
        ctx.lineTo(-reach * 0.13, -reach * 0.4);
      }
      ctx.stroke();
      ctx.restore();
    }
  };

  /* Wide cool aura, then the crisp frosted crystal arms. */
  arm(6.5, 0.15, tint);
  arm(3.4, 0.42, tint);
  arm(1.55, 0.98, COLORS.white);

  /* Delicate hexagonal heart. */
  ctx.strokeStyle = rgba(COLORS.ice, 0.74);
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  for (let i = 0; i < 6; i += 1) {
    const a = (i * TAU) / 6;
    const x = Math.cos(a) * reach * 0.25;
    const y = Math.sin(a) * reach * 0.25;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.stroke();

  ctx.fillStyle = rgba(COLORS.white, 0.98);
  ctx.beginPath();
  ctx.arc(0, 0, 3.1, 0, TAU);
  ctx.fill();

  snowflakeCache.set(key, canvas);
  return canvas;
}

function getCoreGlow() {
  if (coreGlowCanvas) return coreGlowCanvas;

  const size = 256;
  const c = size / 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const glow = ctx.createRadialGradient(c, c, 0, c, c, c);
  glow.addColorStop(0, rgba([255, 255, 255], 0.96));
  glow.addColorStop(0.09, rgba([255, 244, 250], 0.84));
  glow.addColorStop(0.22, rgba([255, 184, 224], 0.42));
  glow.addColorStop(0.43, rgba([160, 192, 255], 0.18));
  glow.addColorStop(0.7, rgba([98, 130, 255], 0.055));
  glow.addColorStop(1, rgba([78, 100, 255], 0));
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(c, c, c, 0, TAU);
  ctx.fill();

  coreGlowCanvas = canvas;
  return canvas;
}

/* M12-A: filtered variants of awakening's private sprites. */
const awakeningVariants = new Map();

function bakedAwakeningVariant(filter, key, base) {
  let keys = awakeningVariants.get(filter);
  if (!keys) {
    keys = new Map();
    awakeningVariants.set(filter, keys);
    while (awakeningVariants.size > 6) {
      awakeningVariants.delete(awakeningVariants.keys().next().value);
    }
  }
  let canvas = keys.get(key);
  if (!canvas) {
    canvas = bakeCanvasFilter(base, filter);
    keys.set(key, canvas);
  }
  return canvas;
}

function dustSpriteFor(tintName, filter) {
  const base = sparkDustSprite(tintName);
  return filter ? bakedAwakeningVariant(filter, `d:${tintName}`, base) : base;
}

function flakeSpriteFor(variant, tintName, filter) {
  const base = snowflakeSprite(variant, tintName);
  return filter ? bakedAwakeningVariant(filter, `s:${variant}:${tintName}`, base) : base;
}

function coreGlowFor(filter) {
  const base = getCoreGlow();
  return filter ? bakedAwakeningVariant(filter, 'c', base) : base;
}

/* ------------------------------------------------------------------ */
/*  Geometry helpers                                                   */
/* ------------------------------------------------------------------ */

/** Broad, softly rounded petal profile, zero at the heart and the tip. */
function petalProfile(s) {
  if (s <= 0 || s >= 1) return 0;
  return (Math.pow(s, 0.58) * Math.pow(1 - s, 0.42)) / 0.506;
}

function pickFrom(rng, list) {
  return list[Math.min(list.length - 1, Math.floor(rng() * list.length))];
}

function randomDirection(rng) {
  return rng() < 0.5 ? -1 : 1;
}

function wrapCCW(angle) {
  let value = angle;
  while (value < 0) value += TAU;
  while (value >= TAU) value -= TAU;
  return value;
}

function centroidOf(points) {
  let x = 0;
  let y = 0;
  for (const point of points) {
    x += point[0];
    y += point[1];
  }
  return [x / points.length, y / points.length];
}

function samplePolygonEdge(poly, rng) {
  const edge = Math.floor(rng() * poly.length);
  const a = poly[edge];
  const b = poly[(edge + 1) % poly.length];
  const t = rng();
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

function sampleBudShell(rng) {
  const roll = rng();
  const facet = roll < 0.4 ? BUD_FACETS[2] : roll < 0.7 ? BUD_FACETS[0] : BUD_FACETS[1];
  const edge = samplePolygonEdge(facet.pts, rng);
  if (rng() < 0.64) {
    return [edge[0] + (rng() - 0.5) * 0.014, edge[1] + (rng() - 0.5) * 0.014];
  }
  const center = centroidOf(facet.pts);
  const k = 0.2 + 0.72 * rng();
  return [center[0] + (edge[0] - center[0]) * k, center[1] + (edge[1] - center[1]) * k];
}

/**
 * Position inside a petal for radial fraction `s` (0 base .. 1 tip) and
 * lateral fraction `v` (-1 .. 1 across the petal's half-width). Petals are
 * rooted at the flower heart, matching the crystal bloom that follows.
 */
function petalPoint(whorl, petalIndex, s, v) {
  const angle = whorl.angle + (petalIndex * TAU) / PETAL_STEPS;
  const lateral = v * whorl.width * petalProfile(s);
  const radial = s * whorl.length;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: cos * radial - sin * lateral,
    y: sin * radial + cos * lateral,
  };
}

/**
 * Samples a point within the star-dust flower. Each particle is assigned to a
 * specific petal and then to its rim, vein, or softly filled interior. The rim
 * receives the largest, brightest share so petal outlines emerge clearly from
 * the cosmic background rather than reading as a diffuse cloud.
 */
function samplePetalPoint(rng, whorl, petalIndex) {
  const petal = petalIndex === undefined ? Math.floor(rng() * PETAL_STEPS) : petalIndex;
  const roll = rng();
  let s;
  let v;
  let boost;
  let weight;

  if (roll < 0.64) {
    /* Luminous petal rim: the primary silhouette. */
    s = 0.05 + rng() * 0.93;
    v = randomDirection(rng) * (0.98 + rng() * 0.04);
    boost = 1.08;
    weight = 1.04;
  } else if (roll < 0.78) {
    /* Central vein. */
    s = 0.08 + rng() * 0.88;
    v = gaussian(rng) * 0.048;
    boost = 0.96;
    weight = 0.82;
  } else {
    /* Translucent, airy fill biased gently toward the rim. */
    s = 0.08 + rng() * 0.88;
    v = randomDirection(rng) * (0.08 + Math.pow(rng(), 0.9) * 0.76);
    boost = 0.78;
    weight = 0.78;
  }

  const point = petalPoint(whorl, petal, s, v);
  point.boost = boost;
  point.weight = weight;
  return point;
}

/** Anchor snowflakes: petal tips and rim shoulders that sketch each petal. */
function buildSnowflakeAnchors() {
  const anchors = [];
  for (let i = 0; i < PETAL_STEPS; i += 1) {
    anchors.push({ whorl: FLOWER_WHORLS.outer, petal: i, s: 0.93, v: 0, weight: 1.18 });
    anchors.push({ whorl: FLOWER_WHORLS.outer, petal: i, s: 0.5, v: 1.02, weight: 0.96 });
    anchors.push({ whorl: FLOWER_WHORLS.outer, petal: i, s: 0.5, v: -1.02, weight: 0.96 });
    anchors.push({ whorl: FLOWER_WHORLS.inner, petal: i, s: 0.89, v: 0, weight: 0.9 });
  }
  return anchors;
}

const SNOWFLAKE_ANCHORS = buildSnowflakeAnchors();

function sampleSnowflakeFlowerTarget(rng) {
  if (rng() < 0.62) {
    const s = 0.42 + rng() * 0.54;
    const side = randomDirection(rng);
    const whorl = rng() < 0.68 ? FLOWER_WHORLS.outer : FLOWER_WHORLS.inner;
    const petal = Math.floor(rng() * PETAL_STEPS);
    return petalPoint(whorl, petal, s, side * (1.02 + rng() * 0.04));
  }

  if (rng() < 0.66) {
    const whorl = rng() < 0.72 ? FLOWER_WHORLS.outer : FLOWER_WHORLS.inner;
    const petal = Math.floor(rng() * PETAL_STEPS);
    const side = randomDirection(rng);
    return petalPoint(
      whorl,
      petal,
      0.2 + rng() * 0.35,
      side * (0.45 + rng() * 0.55),
    );
  }

  const angle = rng() * TAU;
  const r = 1.04 + rng() * 0.3;
  return { x: Math.cos(angle) * r, y: Math.sin(angle) * r };
}

function sampleOrbitTarget(rng, whorls) {
  const mode = rng();
  if (mode < 0.45) {
    const whorl = whorls.outer;
    const petalIndex = Math.floor(rng() * PETAL_STEPS);
    const angle =
      whorl.angle +
      (petalIndex * TAU) / PETAL_STEPS +
      randomDirection(rng) * (0.055 + rng() * 0.055);
    return { radius: 0.94 + rng() * 0.28, angle };
  }
  if (mode < 0.78) {
    return { radius: 1.02 + rng() * 0.48, angle: rng() * TAU };
  }
  const whorl = whorls.inner;
  const petalIndex = Math.floor(rng() * PETAL_STEPS);
  return {
    radius: 0.68 + rng() * 0.22,
    angle: whorl.angle + (petalIndex * TAU) / PETAL_STEPS + randomDirection(rng) * 0.07,
  };
}

/* ------------------------------------------------------------------ */
/*  Awakening scene                                                    */
/* ------------------------------------------------------------------ */

export function createAwakening() {
  let width = 0;
  let height = 0;
  let radius = 0;
  let cx = 0;
  let cy = 0;
  let unit = 1;
  let particles = [];
  /* M12-A: active colour filter during a baked pass (empty when neutral). */
  let activeBake = '';

  function gradedAwake(rgb, alpha) {
    return activeBake ? gradeRgba(activeBake, rgb, alpha) : rgba(rgb, alpha);
  }

  function particleSprite(p) {
    if (!activeBake) return p.sprite;
    if (p.spriteFilter === activeBake) return p.spriteBaked;
    let baked;
    if (p.spriteKind === 'dust') baked = dustSpriteFor(p.spriteTint, activeBake);
    else if (p.spriteKind === 'flake') {
      baked = flakeSpriteFor(p.spriteVariant, p.spriteTint, activeBake);
    } else {
      baked = starSprite(p.spriteTint, activeBake);
    }
    p.spriteFilter = activeBake;
    p.spriteBaked = baked;
    return baked;
  }

  /* Scratch objects reused every frame. No per-particle allocations. */
  const poseA = { x: 0, y: 0 };
  const poseB = { x: 0, y: 0 };
  const poseF = { x: 0, y: 0 };
  const poseO = { x: 0, y: 0 };

  function sampleStart(rng) {
    const halfW = Math.max(width * 0.56, radius * 1.5);
    const halfH = Math.max(height * 0.56, radius * 1.5);
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const x = (rng() * 2 - 1) * halfW;
      const y = (rng() * 2 - 1) * halfH;
      const r = Math.hypot(x, y) / Math.max(1, radius);
      if (r >= 1.34) return { r, angle: Math.atan2(y, x) };
    }
    const angle = rng() * TAU;
    return { r: 1.5 + rng() * 2.2, angle };
  }

  function buildParticles(quality) {
    const rng = createRng(0x5eedfa11);
    const areaFactor = quality?.areaFactor ?? 1;
    const total = Math.round(clamp(1120 * areaFactor, 520, 1500));
    const snowCount = Math.max(28, Math.round(total * 0.06));
    const sparkCount = Math.round(total * 0.022);
    const dustCount = Math.max(1, total - snowCount - sparkCount);

    const whorls = FLOWER_WHORLS;

    unit = clamp(radius / 230, 0.68, 1.18);

    particles = [];

    const addParticle = (kind, options) => {
      const start = sampleStart(rng);
      const gatherStart = AWAKENING.gatherStart + rng() * 0.4;
      const gatherDur = 1.5 + rng() * 0.45;
      const foldStart = AWAKENING.foldStart + rng() * 0.24;
      const foldDur = 0.95 + rng() * 0.28;
      const releaseStart = AWAKENING.bloomStart + 0.03 + rng() * 0.55;
      const releaseDur = 1.05 + rng() * 0.5;
      const orbit = options.orbit;

      particles.push({
        kind,
        sprite: options.sprite,
        spriteKind: options.spriteKind,
        spriteTint: options.spriteTint,
        spriteVariant: options.spriteVariant || 0,
        size: options.size,
        alpha: options.alpha,
        phase: rng() * TAU,
        twinkleSpeed: 0.7 + rng() * 1.9,
        depth: 0.35 + rng() * 0.65,
        front: Boolean(options.front),

        startR: start.r,
        startAngle: start.angle,
        dustOrbit: 0.08 + rng() * 0.16,
        gatherStart,
        gatherDur,
        gatherTurns: 0.78 + rng() * 0.86,
        gatherBulge: 0.1 + rng() * 0.2,

        tx: options.tx,
        ty: options.ty,

        foldStart,
        foldDur,
        foldTurns: 0.18 + rng() * 0.46,
        foldBulge: 0.06 + rng() * 0.13,

        bx: options.bx,
        by: options.by,
        orbitBud: Boolean(options.orbitBud),
        budAngle: rng() * TAU,
        budOrbitR: 0.5 + rng() * 0.42,
        budOrbitSpeed: (0.3 + rng() * 0.38) * (rng() < 0.22 ? -1 : 1),
        budY: -0.05,

        releaseStart,
        releaseDur,
        releaseTurns: 0.34 + rng() * 0.58,
        releaseBulge: 0.1 + rng() * 0.08,

        orbitR: orbit.radius,
        orbitAngle: orbit.angle,
        orbitSpeed: 0.032 + rng() * 0.085,
        orbitDir: rng() < 0.16 ? -1 : 1,
        orbitWobble: 0.018 + rng() * 0.045,
        orbitWobbleSpeed: 0.35 + rng() * 0.75,
      });
    };

    /* --- Star dust: petal rims, veins, airy fill, inner whorl and heart --- */
    for (let i = 0; i < dustCount; i += 1) {
      const roll = rng();
      let target;
      let tint;
      let sizeBase;
      let alphaBase;

      if (roll < 0.07) {
        /* Luminous pistil: a dense, warm heart at the centre of the bloom. */
        const angle = rng() * TAU;
        const r = Math.sqrt(rng()) * 0.125;
        target = { x: Math.cos(angle) * r, y: Math.sin(angle) * r, boost: 1.1, weight: 1 };
        tint = rng() < 0.45 ? 'rose' : pickFrom(rng, ['white', 'white', 'ice', 'lavender']);
        sizeBase = 4.2 + Math.pow(rng(), 1.6) * 4.4;
        alphaBase = 0.82 + rng() * 0.18;
      } else {
        const inner = roll < 0.26;
        const whorl = inner ? whorls.inner : whorls.outer;
        target = samplePetalPoint(rng, whorl, Math.floor(rng() * PETAL_STEPS));
        tint = pickFrom(rng, DUST_TINTS);
        sizeBase = (3.2 + Math.pow(rng(), 1.6) * 6.0) * target.weight;
        alphaBase = 0.68 + rng() * 0.32;
      }

      const bud = sampleBudShell(rng);
      const orbit = sampleOrbitTarget(rng, whorls);

      addParticle(0, {
        sprite: sparkDustSprite(tint),
        spriteKind: 'dust',
        spriteTint: tint,
        size: sizeBase * unit,
        alpha: clamp(alphaBase * target.boost, 0, 1),
        tx: target.x,
        ty: target.y,
        bx: bud[0],
        by: bud[1],
        orbit,
      });
    }

    /* --- Frost snowflakes: petal tips, rim shoulders and orbiting crystals --- */
    for (let i = 0; i < snowCount; i += 1) {
      const anchor = i < SNOWFLAKE_ANCHORS.length ? SNOWFLAKE_ANCHORS[i] : null;
      let target;
      let targetWeight;
      if (anchor) {
        const jitter = (rng() - 0.5) * 0.035;
        target = petalPoint(anchor.whorl, anchor.petal, anchor.s, anchor.v + jitter);
        targetWeight = anchor.weight;
      } else {
        target = sampleSnowflakeFlowerTarget(rng);
        targetWeight = 0.8 + rng() * 0.22;
      }

      const tint = pickFrom(rng, ['white', 'ice', 'ice', 'blue']);
      const variant = rng() < 0.35 ? 1 : 0;
      const orbit = {
        radius: 1.02 + rng() * 0.4,
        angle:
          whorls.outer.angle +
          Math.floor(rng() * PETAL_STEPS) * (TAU / PETAL_STEPS) +
          randomDirection(rng) * (0.05 + rng() * 0.07),
      };

      const particleIndex = particles.length;
      addParticle(1, {
        sprite: snowflakeSprite(variant, tint),
        spriteKind: 'flake',
        spriteTint: tint,
        spriteVariant: variant,
        size: (14 + rng() * 8.5) * targetWeight * unit,
        alpha: clamp(0.78 + rng() * 0.2, 0, 1),
        tx: target.x,
        ty: target.y,
        bx: 0,
        by: 0,
        orbitBud: true,
        orbit,
        front: rng() < 0.38,
      });

      /* Snowflakes linger a little longer, orbiting the condensing bud. */
      const p = particles[particleIndex];
      p.foldStart = 3.92 + rng() * 0.28;
      p.foldDur = 0.95 + rng() * 0.28;
      p.foldTurns = 0.3 + rng() * 0.55;
      p.releaseStart = AWAKENING.bloomStart + 0.08 + rng() * 0.68;
      p.releaseDur = 1.0 + rng() * 0.55;
    }

    /* --- A few soft four-point glints scattered through the petals --- */
    for (let i = 0; i < sparkCount; i += 1) {
      const whorl = rng() < 0.25 ? whorls.inner : whorls.outer;
      const target = samplePetalPoint(rng, whorl, Math.floor(rng() * PETAL_STEPS));
      const bud = sampleBudShell(rng);
      const orbit = sampleOrbitTarget(rng, whorls);
      const tint = pickFrom(rng, ['white', 'white', 'ice', 'rose']);

      addParticle(2, {
        sprite: starSprite(tint),
        spriteKind: 'star',
        spriteTint: tint,
        size: (12 + rng() * 9) * unit,
        alpha: 0.38 + rng() * 0.28,
        tx: target.x,
        ty: target.y,
        bx: bud[0],
        by: bud[1],
        orbit,
        front: rng() < 0.35,
      });
    }
  }

  function resize(nextWidth, nextHeight, quality, layout) {
    width = nextWidth;
    height = nextHeight;
    cx = layout.cx;
    cy = layout.cy;
    radius = Math.max(1, layout.radius);
    buildParticles(quality);
  }

  /* ---------------------------- Poses ------------------------------- */

  function flowerPose(p, time, out) {
    const sway = Math.sin(time * 0.95 + p.phase) * 0.0065;
    const pulse = 1 + 0.0075 * Math.sin(time * 0.68 + p.phase * 0.7);
    out.x = p.tx * pulse - p.ty * sway;
    out.y = p.ty * pulse + p.tx * sway;
  }

  function budPose(p, time, out) {
    if (p.orbitBud) {
      const angle = p.budAngle + time * p.budOrbitSpeed;
      const r = p.budOrbitR + Math.sin(time * 0.9 + p.phase) * 0.025;
      out.x = Math.cos(angle) * r;
      out.y = p.budY + Math.sin(angle) * r * 0.9;
      return;
    }
    out.x = p.bx + Math.sin(time * 1.2 + p.phase) * 0.006 * p.depth;
    out.y = p.by + Math.cos(time * 1.35 + p.phase * 0.7) * 0.006 * p.depth;
  }

  function orbitPose(p, time, out) {
    const angle = p.orbitAngle + time * p.orbitSpeed * p.orbitDir;
    const r = p.orbitR + Math.sin(time * p.orbitWobbleSpeed + p.phase) * p.orbitWobble;
    out.x = Math.cos(angle) * r;
    out.y = Math.sin(angle) * r;
  }

  /** Writes the particle's position (in flower-radius units) into `out`. */
  function computePose(p, time, out) {
    const gather = clamp((time - p.gatherStart) / p.gatherDur, 0, 1);

    if (gather < 1) {
      flowerPose(p, time, poseF);

      if (gather <= 0) {
        /* Gentle drift in the cosmic dust before the inward spiral begins. */
        const lead = clamp((p.gatherStart - time) / 0.7, 0, 1);
        const angle = p.startAngle - lead * lead * p.dustOrbit + Math.sin(time * 0.33 + p.phase) * 0.035 * lead;
        const r = p.startR + Math.cos(time * 0.46 + p.phase) * 0.03 * lead;
        out.x = Math.cos(angle) * r;
        out.y = Math.sin(angle) * r;
        return;
      }

      const e = easeInOutCubic(gather);
      const rStart = p.startR;
      const rEnd = Math.hypot(poseF.x, poseF.y);
      const thetaStart = p.startAngle;
      const thetaEnd = Math.atan2(poseF.y, poseF.x);
      const delta = wrapCCW(thetaEnd - thetaStart) + p.gatherTurns * TAU;
      const theta = thetaStart + delta * e;
      const r = rStart + (rEnd - rStart) * e + Math.sin(Math.PI * e) * p.gatherBulge;
      out.x = Math.cos(theta) * r;
      out.y = Math.sin(theta) * r;
      return;
    }

    flowerPose(p, time, out);

    const fold = clamp((time - p.foldStart) / p.foldDur, 0, 1);
    if (fold > 0) {
      budPose(p, time, poseB);
      if (fold >= 1) {
        out.x = poseB.x;
        out.y = poseB.y;
      } else {
        const e = easeInOutCubic(fold);
        const rStart = Math.hypot(out.x, out.y);
        const rEnd = Math.hypot(poseB.x, poseB.y);
        const thetaStart = Math.atan2(out.y, out.x);
        const thetaEnd = Math.atan2(poseB.y, poseB.x);
        const delta = wrapCCW(thetaEnd - thetaStart) + p.foldTurns * TAU;
        const theta = thetaStart + delta * e;
        const r = rStart + (rEnd - rStart) * e + Math.sin(Math.PI * e) * p.foldBulge;
        out.x = Math.cos(theta) * r;
        out.y = Math.sin(theta) * r;
      }
    }

    const release = clamp((time - p.releaseStart) / p.releaseDur, 0, 1);
    if (release > 0) {
      budPose(p, time, poseB);
      orbitPose(p, time, poseO);

      if (release >= 1) {
        out.x = poseO.x;
        out.y = poseO.y;
      } else {
        const e = easeInOutCubic(release);
        const rStart = Math.hypot(poseB.x, poseB.y);
        const rEnd = Math.hypot(poseO.x, poseO.y);
        const thetaStart = Math.atan2(poseB.y, poseB.x);
        const thetaEnd = Math.atan2(poseO.y, poseO.x);
        const delta =
          wrapCCW(thetaEnd - thetaStart + (p.orbitDir < 0 ? Math.PI : 0)) +
          p.orbitDir * p.releaseTurns * TAU;
        const theta = thetaStart + delta * e;
        const r = rStart + (rEnd - rStart) * e + Math.sin(Math.PI * e) * p.releaseBulge;
        out.x = Math.cos(theta) * r;
        out.y = Math.sin(theta) * r;
      }
    }
  }

  /* --------------------------- Rendering ---------------------------- */

  function drawCoreGlow(ctx, time, pointerX, pointerY) {
    const amount =
      smoothstep(1.9, AWAKENING.silhouetteAt, time) *
      (1 - smoothstep(AWAKENING.bloomStart, AWAKENING.bloomStart + 0.42, time));
    if (amount <= 0.002) return;

    const pulse = 0.9 + 0.1 * Math.sin(time * 1.45);
    const size = radius * (1.55 + 0.06 * Math.sin(time * 1.1));
    const ox = cx + pointerX * radius * 0.022;
    const oy = cy + pointerY * radius * 0.016;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = clamp(amount * 0.5 * pulse, 0, 1);
    if (activeBake) ctx.filter = activeBake;
    ctx.drawImage(getCoreGlow(), ox - size / 2, oy - size / 2, size, size);
    ctx.restore();
  }

  /**
   * Faint light seam tracing each petal while the star-dust silhouette holds.
   * The motes still carry the form; this only binds them into crisp petals.
   */
  function drawSilhouetteGlow(ctx, time, pointerX, pointerY) {
    const gather = smoothstep(1.75, AWAKENING.silhouetteAt - 0.05, time);
    const release = smoothstep(AWAKENING.foldStart - 0.05, AWAKENING.foldStart + 0.8, time);
    const amount = gather * (1 - release);
    if (amount <= 0.003) return;

    const pulse = 0.86 + 0.14 * Math.sin(time * 1.35);
    const alpha = amount * pulse;
    const ox = cx + pointerX * radius * 0.02;
    const oy = cy + pointerY * radius * 0.014;
    const steps = 18;

    const tracePetal = (whorl, petalIndex) => {
      const angle = whorl.angle + (petalIndex * TAU) / PETAL_STEPS;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      ctx.beginPath();
      for (let side = 1; side >= -1; side -= 2) {
        for (let i = 0; i <= steps; i += 1) {
          const step = side === 1 ? i : steps - i;
          const s = 0.04 + (0.94 * step) / steps;
          const lateral = side * whorl.width * petalProfile(s);
          const radial = s * whorl.length;
          const x = (cos * radial - sin * lateral) * radius;
          const y = (sin * radial + cos * lateral) * radius;
          if (side === 1 && i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
      }
      ctx.closePath();
    };

    ctx.save();
    ctx.translate(ox, oy);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    /*
     * Two feathered passes only: a broad aura and a soft seam. They never
     * compete with the motes; they simply help the rim sparkles bloom.
     */
    ctx.lineWidth = Math.max(2, radius * 0.085);
    ctx.strokeStyle = gradedAwake([118, 168, 255], 0.1 * alpha);
    for (const whorl of [FLOWER_WHORLS.outer, FLOWER_WHORLS.inner]) {
      for (let i = 0; i < PETAL_STEPS; i += 1) {
        tracePetal(whorl, i);
        ctx.stroke();
      }
    }

    ctx.lineWidth = Math.max(1.2, radius * 0.022);
    ctx.strokeStyle = gradedAwake([184, 222, 255], 0.075 * alpha);
    for (const whorl of [FLOWER_WHORLS.outer, FLOWER_WHORLS.inner]) {
      for (let i = 0; i < PETAL_STEPS; i += 1) {
        tracePetal(whorl, i);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawBud(ctx, time, pointerX, pointerY) {
    const amount =
      smoothstep(4.18, AWAKENING.budAt, time) *
      (1 - smoothstep(AWAKENING.budDissolveStart, AWAKENING.bloomStart + 0.36, time));
    if (amount <= 0.002) return;

    const dissolve = smoothstep(AWAKENING.budDissolveStart, AWAKENING.bloomStart + 0.36, time);
    const scale = 1 + dissolve * 0.17 + 0.014 * Math.sin(time * 1.35);
    const tilt = Math.sin(time * 0.62 + 0.4) * 0.038 + pointerX * 0.032;
    const ox = cx + pointerX * radius * 0.02;
    const oy = cy + pointerY * radius * 0.014 - radius * 0.02;
    const hair = clamp(1.05 / radius, 0.0038, 0.008);

    ctx.save();
    ctx.translate(ox, oy);
    ctx.rotate(tilt);
    ctx.scale(radius * scale, radius * scale);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = clamp(amount, 0, 1);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    /* The crystal bud keeps per-operation filtering for exact additive
       compositing over its overlapping glass facets. */
    if (activeBake) ctx.filter = activeBake;

    /* Translucent glass facets. */
    for (const facet of BUD_FACETS) {
      const gradient = ctx.createLinearGradient(0, -0.74, 0, 0.36);
      gradient.addColorStop(0, rgba(facet.top, facet.fill * 0.92));
      gradient.addColorStop(0.5, rgba(rgbMix(facet.top, facet.bottom, 0.55), facet.fill * 0.74));
      gradient.addColorStop(1, rgba(facet.bottom, facet.fill * 0.6));

      ctx.beginPath();
      facet.pts.forEach(([x, y], index) => {
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
      ctx.fillStyle = gradient;
      ctx.fill();

      /* Soft outer bloom pass, then the crisp frosted edge. */
      ctx.strokeStyle = rgba(facet.top, 0.16);
      ctx.lineWidth = hair * 4.2;
      ctx.stroke();
      ctx.strokeStyle = rgba([222, 244, 255], 0.86);
      ctx.lineWidth = hair;
      ctx.stroke();
    }

    /* Lit inner ridge on the central spire. */
    ctx.beginPath();
    ctx.moveTo(0.012, -0.74);
    ctx.lineTo(-0.062, -0.11);
    ctx.lineTo(0.018, 0.34);
    ctx.lineTo(0.064, -0.08);
    ctx.closePath();
    const ridge = ctx.createLinearGradient(0, -0.74, 0, 0.36);
    ridge.addColorStop(0, rgba([238, 250, 255], 0.28));
    ridge.addColorStop(0.6, rgba([176, 218, 255], 0.1));
    ridge.addColorStop(1, rgba([255, 206, 234], 0.16));
    ctx.fillStyle = ridge;
    ctx.fill();
    ctx.strokeStyle = rgba([236, 249, 255], 0.52);
    ctx.lineWidth = hair * 0.82;
    ctx.stroke();

    /* Inner fold lines converging toward the warm seed. */
    ctx.strokeStyle = rgba([198, 232, 255], 0.42);
    ctx.lineWidth = hair * 0.78;
    const folds = [
      [-0.215, -0.39, -0.045, 0.04],
      [-0.37, 0.0, -0.05, 0.08],
      [0.16, -0.32, 0.045, 0.04],
      [0.365, 0.0, 0.05, 0.07],
    ];
    ctx.beginPath();
    for (const [x1, y1, x2, y2] of folds) {
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
    }
    ctx.stroke();

    /* Frosted vertex stars. */
    const vertices = [
      [0.012, -0.74],
      [-0.37, 0.0],
      [0.365, 0.0],
      [-0.215, -0.39],
      [0.16, -0.32],
      [-0.02, 0.35],
      [0.03, 0.35],
    ];
    ctx.fillStyle = rgba([243, 252, 255], 0.94);
    for (const [x, y] of vertices) {
      ctx.beginPath();
      ctx.arc(x, y, 0.012, 0, TAU);
      ctx.fill();
    }

    /* A tiny cross-glint on the apex. */
    ctx.strokeStyle = rgba([255, 255, 255], 0.74);
    ctx.lineWidth = hair * 0.8;
    ctx.beginPath();
    ctx.moveTo(0.012, -0.83);
    ctx.lineTo(0.012, -0.66);
    ctx.moveTo(-0.04, -0.74);
    ctx.lineTo(0.064, -0.74);
    ctx.stroke();

    /* Warm rose-peach seed glowing inside the crystal. */
    const seed = ctx.createRadialGradient(0, 0.035, 0, 0, 0.035, 0.24);
    seed.addColorStop(0, rgba([255, 255, 255], 0.98));
    seed.addColorStop(0.14, rgba([255, 238, 218], 0.92));
    seed.addColorStop(0.32, rgba([255, 180, 214], 0.58));
    seed.addColorStop(0.6, rgba([148, 176, 255], 0.22));
    seed.addColorStop(1, rgba([94, 126, 255], 0));
    ctx.fillStyle = seed;
    ctx.beginPath();
    ctx.arc(0, 0.035, 0.24, 0, TAU);
    ctx.fill();

    /* Fine rays around the seed. */
    const seedPulse = 0.82 + 0.18 * Math.sin(time * 1.7);
    ctx.strokeStyle = rgba([255, 226, 236], 0.5 * seedPulse);
    ctx.lineWidth = hair * 0.75;
    ctx.beginPath();
    for (let i = 0; i < 6; i += 1) {
      const a = (i * TAU) / 6 + 0.2;
      const inner = 0.06;
      const outer = 0.135 + (i % 2) * 0.045;
      ctx.moveTo(Math.cos(a) * inner, 0.035 + Math.sin(a) * inner);
      ctx.lineTo(Math.cos(a) * outer, 0.035 + Math.sin(a) * outer);
    }
    ctx.stroke();

    ctx.restore();
  }

  /** Applies pointer parallax and cursor attraction in place (unit space). */
  function applyPointerAndCursor(pose, p, pointerX, pointerY, cursor) {
    const depth = 0.45 + 0.55 * p.depth;
    const px = pose.x + pointerX * 0.022 * depth;
    const py = pose.y + pointerY * 0.016 * depth;

    if (!cursor || cursor.power <= 0.001 || cursor.pull <= 0) {
      pose.x = px;
      pose.y = py;
      return;
    }

    const curX = (cursor.x - cx) / radius;
    const curY = (cursor.y - cy) / radius;
    const reach = cursor.reach / radius;
    const dx = curX - px;
    const dy = curY - py;
    const d2 = dx * dx + dy * dy;
    if (d2 >= reach * reach || d2 < 1e-6) {
      pose.x = px;
      pose.y = py;
      return;
    }

    const d = Math.sqrt(d2);
    const falloff = 1 - d / reach;
    const pull = falloff * falloff * cursor.power * (cursor.pull / radius);
    const toward = pull / d;
    pose.x = px + dx * toward - dy * toward * 0.45;
    pose.y = py + dy * toward + dx * toward * 0.45;
  }

  function drawParticle(ctx, p, time, pointerX, pointerY, cursor, fadeIn, fadeOut, releaseBoost) {
    computePose(p, time, poseA);
    applyPointerAndCursor(poseA, p, pointerX, pointerY, cursor);

    const wave = 0.5 + 0.5 * Math.sin(time * p.twinkleSpeed + p.phase);
    const twinkle = 0.58 + 0.42 * Math.pow(wave, 1.55);
    const alpha = clamp(p.alpha * twinkle * fadeIn * fadeOut * releaseBoost, 0, 1);
    if (alpha <= 0.004) return;

    const sx = cx + poseA.x * radius;
    const sy = cy + poseA.y * radius;
    const size = p.size * (0.9 + 0.1 * twinkle);
    ctx.globalAlpha = alpha;
    ctx.drawImage(particleSprite(p), sx - size * 0.5, sy - size * 0.5, size, size);
  }

  function drawLayer(ctx, time, pointerX, pointerY, cursor, wantFront) {
    const t = clamp(time, 0, AWAKENING.landscapeStart);
    if (t >= AWAKENING.landscapeStart || !particles.length) return;

    const fadeIn = smoothstep(0, 0.55, t);
    const fadeOut = 1 - smoothstep(AWAKENING.releaseFadeStart, AWAKENING.lingerEnd, t);
    if (fadeIn <= 0.002 || fadeOut <= 0.002) return;

    const burstIn = smoothstep(AWAKENING.bloomStart, AWAKENING.bloomStart + 0.25, t);
    const burstOut = smoothstep(AWAKENING.bloomStart + 0.45, AWAKENING.bloomStart + 1.35, t);
    const releaseBoost = 1 + 0.42 * burstIn * (1 - burstOut);

    activeBake = isSceneBakeEnabled() ? getBakeFilters().flower : '';
    ctx.save();
    if (activeBake) ctx.filter = 'none';
    ctx.globalCompositeOperation = 'lighter';

    if (!wantFront) {
      drawCoreGlow(ctx, t, pointerX, pointerY);
      drawSilhouetteGlow(ctx, t, pointerX, pointerY);
    }

    for (let i = 0; i < particles.length; i += 1) {
      const p = particles[i];
      if (p.front !== wantFront) continue;
      drawParticle(ctx, p, t, pointerX, pointerY, cursor, fadeIn, fadeOut, releaseBoost);
    }

    if (!wantFront) {
      drawBud(ctx, t, pointerX, pointerY);
    }

    ctx.restore();
    activeBake = '';
  }

  function drawBack(ctx, time, pointerX = 0, pointerY = 0, cursor = null, reduceMotion = false) {
    if (reduceMotion) return;
    drawLayer(ctx, time, pointerX, pointerY, cursor, false);
  }

  function drawFront(ctx, time, pointerX = 0, pointerY = 0, cursor = null, reduceMotion = false) {
    if (reduceMotion) return;
    drawLayer(ctx, time, pointerX, pointerY, cursor, true);
  }

  /* -------------------------- Public state -------------------------- */

  /**
   * Timeline hand-off used by cosmic-scene and available to a future floating
   * crystal scene. `anchor` is deliberately independent of the intro particles.
   */
  function evaluate(time) {
    const t = Math.max(0, time);
    return {
      flowerReveal: smoothstep(AWAKENING.bloomStart, AWAKENING.bloomEnd, t),
      networkReveal: smoothstep(AWAKENING.bloomStart + 0.1, AWAKENING.bloomEnd - 0.45, t),
      active: t < AWAKENING.landscapeStart,
    };
  }

  function getState(time) {
    const t = Math.max(0, time);
    let phase = 'cosmic';
    if (t >= AWAKENING.landscapeStart) phase = 'landscape';
    else if (t >= AWAKENING.bloomEnd) phase = 'awakened';
    else if (t >= AWAKENING.bloomStart) phase = 'blooming';
    else if (t >= AWAKENING.budAt) phase = 'bud';
    else if (t >= AWAKENING.foldStart) phase = 'folding';
    else if (t >= AWAKENING.silhouetteAt) phase = 'silhouette';
    else if (t >= AWAKENING.gatherStart) phase = 'gathering';

    return {
      phase,
      gather: clamp((t - AWAKENING.gatherStart) / (AWAKENING.silhouetteAt - AWAKENING.gatherStart), 0, 1),
      bud: smoothstep(AWAKENING.foldStart, AWAKENING.budAt, t),
      bloom: smoothstep(AWAKENING.bloomStart, AWAKENING.bloomEnd, t),
      complete: t >= AWAKENING.bloomEnd,
      handoffReady: t >= AWAKENING.landscapeStart,
    };
  }

  function getAnchor() {
    if (!radius) return null;
    return { x: cx, y: cy, radius, halfExtent: radius * 1.11 };
  }

  return { resize, drawBack, drawFront, evaluate, getState, getAnchor };
}
