import { clamp, createRng } from '../core/random.js?v=9';
import { flowerLayoutFor } from './flower.js?v=18';
import { COLORS, rgba } from './palette.js?v=10';
import { dotSprite, glowSprite } from './sprites.js?v=12';

const TAU = Math.PI * 2;
const LINE_TINTS = ['cyan', 'cyan', 'blue', 'blue', 'ice'];

/*
 * Milestone 3 — geometric network.
 *
 * Three depths frame the bloom without ever covering it:
 *   1. Halo   : two faint faceted ellipses orbiting the flower.
 *   2. Floor  : a delicate perspective fan with concentric arcs beneath the mirror.
 *   3. Shards : irregular faceted constellations anchored in the free space beside it.
 *   4. Accents: small prismatic rhombi near the corners for a close foreground.
 *
 * Every structure shares the same node/edge/pulse model. During resize the
 * screen is split into the bloom zone, the reflection zone and open sky, and
 * geometric nodes are only kept in open sky. Light pulses ride the edges.
 */

function pickTint(rng) {
  return LINE_TINTS[Math.floor(rng() * LINE_TINTS.length)];
}

function makePulse(rng, { speedMin = 0.08, speedMax = 0.15, sizeMin = 10, sizeMax = 16, alphaMin = 0.45, alphaMax = 0.78 } = {}) {
  return {
    offset: rng(),
    speed: speedMin + rng() * (speedMax - speedMin),
    dir: rng() < 0.82 ? 1 : -1,
    size: sizeMin + rng() * (sizeMax - sizeMin),
    alpha: alphaMin + rng() * (alphaMax - alphaMin),
  };
}

function makeLayer(config) {
  return {
    nodes: [],
    edges: [],
    arcs: [],
    parallax: 0,
    parallaxY: null,
    pivotX: 0,
    pivotY: 0,
    swayX: 0,
    swayY: 0,
    swaySpeedX: 0.05,
    swaySpeedY: 0.04,
    phase: 0,
    rotAmp: 0,
    rotSpeed: 0.04,
    rotPhase: 0,
    baseRot: 0,
    pointerRot: 0,
    breathAmp: 0,
    breathSpeed: 0.05,
    breathPhase: 0,
    ox: 0,
    oy: 0,
    cos: 1,
    sin: 0,
    scale: 1,
    ...config,
  };
}

function addNode(layer, lx, ly, options = {}) {
  const node = {
    lx,
    ly,
    sx: 0,
    sy: 0,
    boost: 1,
    size: 2,
    halo: 0,
    alpha: 0.6,
    tint: 'ice',
    phase: 0,
    twinkleSpeed: 0.8,
    twinkleDepth: 0.25,
    selected: false,
    visible: true,
    ...options,
  };
  node.glow = node.halo > 0 ? glowSprite(node.tint) : null;
  node.fill = node.selected ? COLORS.white : COLORS[node.tint];
  layer.nodes.push(node);
  return layer.nodes.length - 1;
}

function addEdge(layer, a, b, options = {}) {
  const tint = options.tint ?? pickTint(layer.rng ?? (() => 0.5));
  const pulses = options.pulses ?? (options.pulse ? [options.pulse] : []);
  layer.edges.push({
    a,
    b,
    tint,
    color: COLORS[tint] ?? COLORS.blue,
    sprite: dotSprite(tint),
    width: options.width ?? 0.9,
    alpha: options.alpha ?? 0.22,
    phase: options.phase ?? 0,
    shimmerSpeed: options.shimmerSpeed ?? 0.45,
    pulses,
    pulseBoost: options.pulseBoost ?? 1,
  });
  return layer.edges.length - 1;
}

/* ------------------------------------------------------------------ */
/*  Safe space around the flower                                      */
/* ------------------------------------------------------------------ */

function isClear(x, y, width, height, layout, pad = 12) {
  if (x < pad || x > width - pad || y < pad || y > height - pad) return false;

  const { cx, cy, radius, horizon } = layout;

  /* Bloom exclusion: half-extent is 1.11r, keep a little breathing room. */
  let dx = (x - cx) / (radius * 1.32);
  let dy = (y - cy) / (radius * 1.3);
  if (dx * dx + dy * dy < 1) return false;

  /* Reflected flower exclusion beneath the horizon. */
  dx = (x - cx) / (radius * 1.36);
  dy = (y - (horizon + radius * 0.5)) / (radius * 0.62);
  if (dx * dx + dy * dy < 1) return false;

  return true;
}

function segmentClear(ax, ay, bx, by, width, height, layout, pad = 12) {
  for (let i = 1; i <= 4; i += 1) {
    const t = i / 5;
    if (!isClear(ax + (bx - ax) * t, ay + (by - ay) * t, width, height, layout, pad)) {
      return false;
    }
  }
  return true;
}

/* ------------------------------------------------------------------ */
/*  1. Orbiting faceted halo (far depth)                              */
/* ------------------------------------------------------------------ */

function buildHalo(width, height, layout) {
  const rng = createRng(0x9e7a11);
  const r = layout.radius;
  const layer = makeLayer({
    id: 'halo',
    rng,
    parallax: 9,
    parallaxY: 7,
    pivotX: layout.cx,
    pivotY: layout.cy,
    swayX: 2.4,
    swayY: 1.9,
    swaySpeedX: 0.07,
    swaySpeedY: 0.055,
    phase: 0.6,
    rotAmp: 0.021,
    rotSpeed: 0.043,
    rotPhase: 1.1,
    pointerRot: 0.016,
    breathAmp: 0.013,
    breathSpeed: 0.052,
    breathPhase: 0.4,
  });

  const rx1 = Math.min(r * 1.52, width * 0.47);
  const ry1 = Math.min(r * 1.44, Math.max(r * 1.18, layout.cy - 24));
  const rx2 = Math.min(r * 2.02, width * 0.49);
  const ry2 = Math.min(r * 1.86, Math.max(r * 1.28, layout.cy - 12));

  const innerCount = width < 520 ? 10 : 12;
  const outerCount = width < 520 ? 12 : 16;

  const inner = [];
  const innerStart = -Math.PI / 2 + rng() * 0.16;
  for (let i = 0; i < innerCount; i += 1) {
    const angle = innerStart + (i / innerCount) * TAU + (rng() - 0.5) * 0.1;
    const lx = Math.cos(angle) * rx1;
    const ly = Math.sin(angle) * ry1;
    const selected = i % 3 === 0;
    inner.push(
      addNode(layer, lx, ly, {
        size: selected ? 1.9 + rng() * 0.7 : 1.3 + rng() * 0.4,
        halo: selected ? 16 + rng() * 8 : 0,
        alpha: selected ? 0.56 + rng() * 0.2 : 0.34 + rng() * 0.16,
        tint: rng() < 0.4 ? 'cyan' : rng() < 0.7 ? 'ice' : 'blue',
        phase: rng() * TAU,
        twinkleSpeed: 0.35 + rng() * 0.55,
        twinkleDepth: 0.26,
        selected,
      }),
    );
  }

  const outer = [];
  const outerPoints = [];
  const outerStart = -Math.PI / 2 + 0.12 + rng() * 0.16;
  for (let i = 0; i < outerCount; i += 1) {
    const angle = outerStart + (i / outerCount) * TAU + (rng() - 0.5) * 0.08;
    const lx = Math.cos(angle) * rx2;
    const ly = Math.sin(angle) * ry2;
    const selected = i % 4 === 0;
    outerPoints.push({ lx, ly });
    outer.push(
      addNode(layer, lx, ly, {
        size: selected ? 1.7 + rng() * 0.6 : 1.2 + rng() * 0.4,
        halo: selected ? 14 + rng() * 7 : 0,
        alpha: selected ? 0.5 + rng() * 0.18 : 0.3 + rng() * 0.14,
        tint: rng() < 0.45 ? 'blue' : rng() < 0.75 ? 'cyan' : 'ice',
        phase: rng() * TAU,
        twinkleSpeed: 0.3 + rng() * 0.5,
        twinkleDepth: 0.24,
        selected,
      }),
    );
  }

  /* Inner ring, with a pulse gliding on every third edge. */
  for (let i = 0; i < innerCount; i += 1) {
    addEdge(layer, inner[i], inner[(i + 1) % innerCount], {
      tint: pickTint(rng),
      width: 0.68 + rng() * 0.2,
      alpha: 0.16 + rng() * 0.08,
      phase: rng() * TAU,
      shimmerSpeed: 0.3 + rng() * 0.25,
      pulse:
        i % 4 === 1
          ? makePulse(rng, { speedMin: 0.05, speedMax: 0.085, sizeMin: 11, sizeMax: 15, alphaMin: 0.4, alphaMax: 0.62 })
          : null,
    });
  }

  /* Outer ring, dimmer and slower. */
  for (let i = 0; i < outerCount; i += 1) {
    const pulse =
      i % 5 === 0
        ? makePulse(rng, { speedMin: 0.04, speedMax: 0.07, sizeMin: 11, sizeMax: 15, alphaMin: 0.36, alphaMax: 0.58 })
        : null;
    addEdge(layer, outer[i], outer[(i + 1) % outerCount], {
      tint: pickTint(rng),
      width: 0.62 + rng() * 0.18,
      alpha: 0.12 + rng() * 0.07,
      phase: rng() * TAU,
      shimmerSpeed: 0.24 + rng() * 0.2,
      pulse,
    });
  }

  /* A few faceted chords give the rings a crystalline, half-built geometry. */
  for (let i = 2; i < outerCount; i += 4) {
    addEdge(layer, outer[i], outer[(i + 2) % outerCount], {
      tint: rng() < 0.5 ? 'cyan' : 'ice',
      width: 0.6 + rng() * 0.14,
      alpha: 0.085 + rng() * 0.045,
      phase: rng() * TAU,
      shimmerSpeed: 0.22 + rng() * 0.2,
    });
  }

  /* Radial spokes join the two rings, alternating so the halo stays airy. */
  for (let i = 0; i < innerCount; i += 2) {
    let best = 0;
    let bestD = Infinity;
    const a = layer.nodes[inner[i]];
    for (let j = 0; j < outerCount; j += 1) {
      const dx = a.lx - outerPoints[j].lx;
      const dy = a.ly - outerPoints[j].ly;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = j;
      }
    }
    const pulse =
      i % 6 === 0
        ? makePulse(rng, { speedMin: 0.06, speedMax: 0.1, sizeMin: 10, sizeMax: 14, alphaMin: 0.36, alphaMax: 0.58 })
        : null;
    addEdge(layer, inner[i], outer[best], {
      tint: rng() < 0.5 ? 'cyan' : 'blue',
      width: 0.6 + rng() * 0.14,
      alpha: 0.1 + rng() * 0.055,
      phase: rng() * TAU,
      shimmerSpeed: 0.25 + rng() * 0.2,
      pulse,
    });
  }

  return layer;
}

/* ------------------------------------------------------------------ */
/*  2. Perspective floor fan (beneath the flower)                     */
/* ------------------------------------------------------------------ */

function buildFloor(width, height, layout) {
  const rng = createRng(0xf100a);
  const { cx, horizon, radius } = layout;
  const floorTop = layout.reflectionEnd + Math.max(3, radius * 0.02);
  const bottom = height - Math.max(3, height * 0.004);
  const band = bottom - floorTop;
  if (band < 24) return null;

  const centerY = horizon + radius * 0.14;
  const layer = makeLayer({
    id: 'floor',
    rng,
    parallax: 10,
    parallaxY: 7,
    pivotX: cx,
    pivotY: centerY,
    swayX: 1.8,
    swayY: 1.1,
    swaySpeedX: 0.05,
    swaySpeedY: 0.041,
    phase: 1.7,
    breathAmp: 0.006,
    breathSpeed: 0.046,
    breathPhase: 0.8,
  });

  const arcCount = band < 62 ? 2 : 3;
  const fractions = arcCount === 3 ? [0.34, 0.67, 0.99] : [0.5, 0.99];
  const rxFactor = width > height * 1.15 ? 3.08 : 2.45;
  const arcs = [];

  for (let a = 0; a < arcCount; a += 1) {
    const bottomY = floorTop + band * fractions[a];
    const ry = bottomY - centerY;
    const rx = ry * rxFactor;
    const tint = a === 0 ? 'cyan' : a === 1 ? 'ice' : 'blue';
    arcs.push({
      rx,
      ry,
      tint,
      color: COLORS[tint],
      alpha: 0.23 - a * 0.028 + rng() * 0.045,
      width: 0.92 - a * 0.07,
      phase: rng() * TAU,
      shimmerSpeed: 0.26 + rng() * 0.22,
    });
  }
  layer.arcs = arcs;

  const sideRays = width < 520 ? 5 : width < 900 ? 7 : 8;
  const angleMax = Math.atan2(width * 0.6, Math.max(40, height - centerY));
  const startDepth = floorTop - centerY;
  const endDepth = bottom - centerY;

  for (let k = -sideRays; k <= sideRays; k += 1) {
    const angle = (k / sideRays) * angleMax;
    const sin = Math.sin(angle);
    const cos = Math.cos(angle);
    const sx = (startDepth / cos) * sin;
    const sy = startDepth;
    const ex = (endDepth / cos) * sin;
    const ey = endDepth;

    if ((cx + sx < -40 && cx + ex < -40) || (cx + sx > width + 40 && cx + ex > width + 40)) {
      continue;
    }

    const startIdx = addNode(layer, sx, sy, { visible: false, alpha: 0 });
    const endIdx = addNode(layer, ex, ey, { visible: false, alpha: 0 });
    const edgeTint = k % 3 === 0 ? 'blue' : k % 3 === 1 ? 'cyan' : 'ice';
    const edgeAlpha = (Math.abs(k) === sideRays ? 0.13 : 0.17) + rng() * 0.065;
    const pulseChance = Math.abs(k) % 2 === 0 ? 0.85 : 0.3;

    addEdge(layer, startIdx, endIdx, {
      tint: edgeTint,
      width: 0.78 + rng() * 0.2,
      alpha: edgeAlpha,
      phase: rng() * TAU,
      shimmerSpeed: 0.22 + rng() * 0.22,
      pulse:
        rng() < pulseChance
          ? makePulse(rng, { speedMin: 0.11, speedMax: 0.19, sizeMin: 11, sizeMax: 17, alphaMin: 0.4, alphaMax: 0.68 })
          : null,
    });

    /* Luminous nodes where the rays cross the arcs. */
    for (let a = 0; a < arcs.length; a += 1) {
      const arc = arcs[a];
      const denom = Math.sqrt((sin / arc.rx) ** 2 + (cos / arc.ry) ** 2);
      const t = 1 / denom;
      const lx = t * sin;
      const ly = t * cos;
      const px = cx + lx;
      const py = centerY + ly;
      if (py < floorTop + 2 || py > bottom - 2 || px < 4 || px > width - 4) continue;

      const selected =
        k === 0 ||
        (Math.abs(k) === 3 && a !== 1) ||
        rng() < 0.06;
      const tint = rng() < 0.42 ? 'cyan' : rng() < 0.74 ? 'ice' : 'blue';

      addNode(layer, lx, ly, {
        size: selected ? 2.2 + rng() * 0.9 : 1.25 + rng() * 0.6,
        halo: selected ? 17 + rng() * 11 : 0,
        alpha: selected ? 0.6 + rng() * 0.24 : 0.34 + rng() * 0.2,
        tint,
        phase: rng() * TAU,
        twinkleSpeed: 0.36 + rng() * 0.55,
        twinkleDepth: selected ? 0.28 : 0.18,
        selected,
      });
    }
  }

  return layer;
}

/* ------------------------------------------------------------------ */
/*  3. Faceted constellation shards (mid depth)                       */
/* ------------------------------------------------------------------ */

const SHARD_ANCHORS = Object.freeze([
  { x: 0.125, y: 0.17, r: 1.0 },
  { x: 0.875, y: 0.17, r: 1.0 },
  { x: 0.085, y: 0.43, r: 0.95 },
  { x: 0.915, y: 0.43, r: 0.95 },
  { x: 0.095, y: 0.68, r: 0.9 },
  { x: 0.905, y: 0.68, r: 0.9 },
  { x: 0.3, y: 0.9, r: 0.82 },
  { x: 0.7, y: 0.9, r: 0.82 },
  { x: 0.5, y: 0.075, r: 0.76 },
]);

function buildShards(width, height, layout) {
  const rng = createRng(0x5a4d3e);
  const layers = [];
  const baseR = clamp(Math.min(width, height) * 0.082, 44, 92);

  for (const anchor of SHARD_ANCHORS) {
    /* On narrow screens the floor fan owns the lower band, so keep it clean. */
    if (anchor.y > 0.85 && width < 520) continue;
    const ax = anchor.x * width;
    const ay = anchor.y * height;
    const R = baseR * anchor.r * (0.9 + rng() * 0.2);
    const count = 5 + Math.floor(rng() * 3);
    const baseRot = rng() * TAU;

    if (!isClear(ax, ay, width, height, layout, 18)) continue;

    const points = [];
    for (let i = 0; i < count; i += 1) {
      const angle = baseRot + (i / count) * TAU + (rng() - 0.5) * 0.26;
      const rad = R * (0.74 + rng() * 0.32);
      const lx = Math.cos(angle) * rad;
      const ly = Math.sin(angle) * rad * 0.92;
      if (!isClear(ax + lx, ay + ly, width, height, layout, 16)) continue;
      points.push({ lx, ly, angle });
    }
    if (points.length < 3) continue;

    const layer = makeLayer({
      id: 'shard',
      rng,
      parallax: 19 + rng() * 5,
      parallaxY: 14 + rng() * 4,
      pivotX: ax,
      pivotY: ay,
      swayX: 4 + rng() * 4,
      swayY: 3 + rng() * 3,
      swaySpeedX: 0.07 + rng() * 0.045,
      swaySpeedY: 0.055 + rng() * 0.04,
      phase: rng() * TAU,
      rotAmp: 0.024 + rng() * 0.02,
      rotSpeed: 0.045 + rng() * 0.03,
      rotPhase: rng() * TAU,
      pointerRot: 0.012,
      breathAmp: 0.015 + rng() * 0.015,
      breathSpeed: 0.055 + rng() * 0.03,
      breathPhase: rng() * TAU,
    });

    const indices = points.map((point, k) => {
      const selected = k === 0;
      return addNode(layer, point.lx, point.ly, {
        size: selected ? 2.1 + rng() * 0.8 : 1.5 + rng() * 0.5,
        halo: selected ? 19 + rng() * 10 : 0,
        alpha: selected ? 0.6 + rng() * 0.22 : 0.36 + rng() * 0.18,
        tint: rng() < 0.42 ? 'cyan' : rng() < 0.7 ? 'ice' : 'blue',
        phase: rng() * TAU,
        twinkleSpeed: 0.4 + rng() * 0.6,
        twinkleDepth: 0.27,
        selected,
      });
    });

    const m = points.length;
    const world = points.map((p) => ({ x: ax + p.lx, y: ay + p.ly }));

    /* Outer facet edges, keeping the ring intact across small gaps only. */
    for (let k = 0; k < m; k += 1) {
      const next = (k + 1) % m;
      const gap = (points[next].angle - points[k].angle + TAU) % TAU;
      if (gap > TAU * 0.52) continue;
      if (!segmentClear(world[k].x, world[k].y, world[next].x, world[next].y, width, height, layout, 14)) {
        continue;
      }
      addEdge(layer, indices[k], indices[next], {
        tint: pickTint(rng),
        width: 0.82 + rng() * 0.22,
        alpha: 0.22 + rng() * 0.1,
        phase: rng() * TAU,
        shimmerSpeed: 0.3 + rng() * 0.3,
        pulse:
          rng() < 0.3
            ? makePulse(rng, { speedMin: 0.08, speedMax: 0.14, sizeMin: 11, sizeMax: 15, alphaMin: 0.42, alphaMax: 0.7 })
            : null,
      });
    }

    /* Skip-one chords split the shard into facets. */
    if (m >= 5) {
      for (let k = 0; k < m; k += 1) {
        if (rng() >= 0.5) continue;
        const j = (k + 2) % m;
        if (!segmentClear(world[k].x, world[k].y, world[j].x, world[j].y, width, height, layout, 14)) {
          continue;
        }
        addEdge(layer, indices[k], indices[j], {
          tint: rng() < 0.55 ? 'cyan' : 'ice',
          width: 0.66 + rng() * 0.16,
          alpha: 0.13 + rng() * 0.055,
          phase: rng() * TAU,
          shimmerSpeed: 0.26 + rng() * 0.24,
          pulse:
            rng() < 0.14
              ? makePulse(rng, { speedMin: 0.08, speedMax: 0.13, sizeMin: 9, sizeMax: 13, alphaMin: 0.36, alphaMax: 0.58 })
              : null,
        });
      }
    }

    /* A warm luminous hub with spokes turns the polygon into a crystal facet. */
    const hubX = (rng() - 0.5) * R * 0.3;
    const hubY = (rng() - 0.5) * R * 0.24;
    if (isClear(ax + hubX, ay + hubY, width, height, layout, 16)) {
      const hub = addNode(layer, hubX, hubY, {
        size: 2.5 + rng() * 0.7,
        halo: 24 + rng() * 10,
        alpha: 0.68 + rng() * 0.2,
        tint: rng() < 0.5 ? 'ice' : 'cyan',
        phase: rng() * TAU,
        twinkleSpeed: 0.45 + rng() * 0.5,
        twinkleDepth: 0.26,
        selected: true,
      });
      const spokeStride = Math.max(1, Math.floor(m / 3));
      for (let k = 0; k < m; k += spokeStride) {
        if (rng() >= 0.72) continue;
        if (!segmentClear(ax + hubX, ay + hubY, world[k].x, world[k].y, width, height, layout, 14)) {
          continue;
        }
        addEdge(layer, hub, indices[k], {
          tint: rng() < 0.5 ? 'cyan' : 'blue',
          width: 0.68 + rng() * 0.16,
          alpha: 0.14 + rng() * 0.06,
          phase: rng() * TAU,
          shimmerSpeed: 0.28 + rng() * 0.24,
          pulse:
            rng() < 0.16
              ? makePulse(rng, { speedMin: 0.08, speedMax: 0.13, sizeMin: 9, sizeMax: 13, alphaMin: 0.36, alphaMax: 0.58 })
              : null,
        });
      }
    }

    if (layer.edges.length >= 3) layers.push(layer);
  }

  return layers;
}

/* ------------------------------------------------------------------ */
/*  4. Prismatic corner accents (near depth)                          */
/* ------------------------------------------------------------------ */

const ACCENT_ANCHORS = Object.freeze([
  { x: 0.058, y: 0.11 },
  { x: 0.942, y: 0.11 },
  { x: 0.058, y: 0.9 },
  { x: 0.942, y: 0.9 },
]);

function buildAccents(width, height, layout) {
  const rng = createRng(0xacc3e7);
  const layers = [];
  const baseR = clamp(Math.min(width, height) * 0.036, 15, 38);

  for (const anchor of ACCENT_ANCHORS) {
    const R = baseR * (0.9 + rng() * 0.2);
    const tilt = (rng() - 0.5) * 0.24;
    const ax = anchor.x * width;
    const ay = anchor.y * height;

    if (!isClear(ax, ay, width, height, layout, 8)) continue;

    const cos = Math.cos(tilt);
    const sin = Math.sin(tilt);
    const raw = [
      { lx: 0, ly: -R * 1.22 },
      { lx: R * 0.88, ly: 0 },
      { lx: 0, ly: R * 1.22 },
      { lx: -R * 0.88, ly: 0 },
    ];
    const verts = raw.map((v) => ({ lx: v.lx * cos - v.ly * sin, ly: v.lx * sin + v.ly * cos }));

    if (verts.some((v) => !isClear(ax + v.lx, ay + v.ly, width, height, layout, 8))) continue;

    const layer = makeLayer({
      id: 'accent',
      rng,
      parallax: 27 + rng() * 6,
      parallaxY: 20 + rng() * 4,
      pivotX: ax,
      pivotY: ay,
      swayX: 3 + rng() * 3,
      swayY: 2.4 + rng() * 2.4,
      swaySpeedX: 0.065 + rng() * 0.04,
      swaySpeedY: 0.052 + rng() * 0.035,
      phase: rng() * TAU,
      rotAmp: 0.05 + rng() * 0.03,
      rotSpeed: 0.06 + rng() * 0.03,
      rotPhase: rng() * TAU,
      pointerRot: 0.02,
      breathAmp: 0.02 + rng() * 0.015,
      breathSpeed: 0.06 + rng() * 0.03,
      breathPhase: rng() * TAU,
    });

    const cornerTints = ['cyan', 'ice', 'cyan', 'ice'];
    const corners = verts.map((v, k) =>
      addNode(layer, v.lx, v.ly, {
        size: 2 + rng() * 0.7,
        halo: 15 + rng() * 7,
        alpha: 0.6 + rng() * 0.2,
        tint: cornerTints[k],
        phase: rng() * TAU,
        twinkleSpeed: 0.4 + rng() * 0.5,
        twinkleDepth: 0.26,
        selected: k === 0,
      }),
    );
    const core = addNode(layer, 0, 0, {
      size: 2.6 + rng() * 0.8,
      halo: 26 + rng() * 10,
      alpha: 0.68 + rng() * 0.2,
      tint: 'ice',
      phase: rng() * TAU,
      twinkleSpeed: 0.45 + rng() * 0.5,
      twinkleDepth: 0.24,
      selected: true,
    });

    for (let k = 0; k < 4; k += 1) {
      addEdge(layer, corners[k], corners[(k + 1) % 4], {
        tint: k % 2 === 0 ? 'cyan' : 'blue',
        width: 0.95 + rng() * 0.2,
        alpha: 0.3 + rng() * 0.1,
        phase: rng() * TAU,
        shimmerSpeed: 0.34 + rng() * 0.3,
        pulse:
          k === 0 && rng() < 0.78
            ? makePulse(rng, { speedMin: 0.09, speedMax: 0.15, sizeMin: 10, sizeMax: 14, alphaMin: 0.42, alphaMax: 0.68 })
            : null,
      });
      addEdge(layer, core, corners[k], {
        tint: k % 2 === 0 ? 'ice' : 'blue',
        width: 0.64 + rng() * 0.14,
        alpha: 0.14 + rng() * 0.06,
        phase: rng() * TAU,
        shimmerSpeed: 0.28 + rng() * 0.24,
      });
    }

    layers.push(layer);
  }

  return layers;
}

/* ------------------------------------------------------------------ */
/*  Layer                                                             */
/* ------------------------------------------------------------------ */

export function createNetworkLayer() {
  let width = 0;
  let height = 0;
  let layout = null;
  let layers = [];
  let floorLayer = null;
  let nodeLayers = [];
  let floorPulseGroups = [];
  let pulseGroups = [];

  function nodeBounds(layer, pad = 8) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const node of layer.nodes) {
      if (node.lx < minX) minX = node.lx;
      if (node.lx > maxX) maxX = node.lx;
      if (node.ly < minY) minY = node.ly;
      if (node.ly > maxY) maxY = node.ly;
    }
    return { minX: minX - pad, maxX: maxX + pad, minY: minY - pad, maxY: maxY + pad };
  }

  /*
   * The line work for each structure is painted once per resize into its own
   * small transparent canvas (in local layer coordinates). Per frame the
   * layer is composited with a single transformed drawImage, which keeps the
   * animated pulses and nodes as the only per-frame vector work.
   */
  function bakeLayer(layer, bounds, bakeDpr) {
    const minX = Math.floor(bounds.minX);
    const minY = Math.floor(bounds.minY);
    const maxX = Math.ceil(bounds.maxX);
    const maxY = Math.ceil(bounds.maxY);
    const w = Math.max(2, maxX - minX);
    const h = Math.max(2, maxY - minY);

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(2, Math.ceil(w * bakeDpr));
    canvas.height = Math.max(2, Math.ceil(h * bakeDpr));
    const bctx = canvas.getContext('2d');
    bctx.setTransform(bakeDpr, 0, 0, bakeDpr, -minX * bakeDpr, -minY * bakeDpr);
    bctx.globalCompositeOperation = 'lighter';
    bctx.lineCap = 'round';
    bctx.lineJoin = 'round';

    /* Soft halos around selected nodes are baked in; the live pass only adds
     * extra glow when the pointer or finger passes close by. */
    for (const node of layer.nodes) {
      if (!node.visible || !node.selected || !node.glow) continue;
      const size = node.halo;
      bctx.globalAlpha = Math.min(1, node.alpha * 0.62);
      bctx.drawImage(node.glow, node.lx - size * 0.5, node.ly - size * 0.5, size, size);
    }
    bctx.globalAlpha = 1;

    /* Floor arcs, in local pivot coordinates. */
    for (const arc of layer.arcs) {
      bctx.beginPath();
      bctx.ellipse(0, 0, arc.rx, arc.ry, 0, 0, Math.PI, false);
      bctx.strokeStyle = rgba(arc.color, Math.min(0.55, arc.alpha * 0.25));
      bctx.lineWidth = arc.width * 2.8;
      bctx.stroke();
      bctx.strokeStyle = rgba(arc.color, Math.min(0.75, arc.alpha));
      bctx.lineWidth = arc.width;
      bctx.stroke();
    }

    /* Straight edges. */
    for (const edge of layer.edges) {
      const a = layer.nodes[edge.a];
      const b = layer.nodes[edge.b];
      bctx.beginPath();
      bctx.moveTo(a.lx, a.ly);
      bctx.lineTo(b.lx, b.ly);
      bctx.strokeStyle = rgba(edge.color, Math.min(0.6, edge.alpha * 0.24));
      bctx.lineWidth = edge.width * 2.7;
      bctx.stroke();
      bctx.strokeStyle = rgba(edge.color, Math.min(0.82, edge.alpha));
      bctx.lineWidth = edge.width;
      bctx.stroke();
    }

    layer.canvas = canvas;
    layer.bounds = { x: minX, y: minY, w, h };
    layer.glintSpeed = 0.16 + (layer.phase % 0.14);
    layer.glintPhase = layer.phase * 3.1;
  }

  function resize(nextWidth, nextHeight, _quality, nextDpr = 1) {
    width = nextWidth;
    height = nextHeight;
    layout = flowerLayoutFor(width, height);

    const bakeDpr = clamp(nextDpr || 1, 1, 1.6);

    layers = [buildHalo(width, height, layout)];
    floorLayer = buildFloor(width, height, layout);
    layers.push(...buildShards(width, height, layout));
    layers.push(...buildAccents(width, height, layout));
    nodeLayers = floorLayer ? [floorLayer, ...layers] : layers;

    for (const layer of layers) {
      bakeLayer(layer, nodeBounds(layer, 9), bakeDpr);
    }

    if (floorLayer) {
      const floorTop = layout.reflectionEnd + Math.max(3, layout.radius * 0.02);
      const bottom = height - Math.max(3, height * 0.004);
      bakeLayer(
        floorLayer,
        {
          minX: -width * 0.5 - 28,
          maxX: width * 0.5 + 28,
          minY: floorTop - floorLayer.pivotY - 4,
          maxY: bottom - floorLayer.pivotY + 4,
        },
        bakeDpr,
      );
    }

    floorPulseGroups = [];
    pulseGroups = [];
    if (floorLayer) {
      for (const edge of floorLayer.edges) {
        if (edge.pulses.length) floorPulseGroups.push({ layer: floorLayer, edge });
      }
    }
    for (const layer of layers) {
      for (const edge of layer.edges) {
        if (edge.pulses.length) pulseGroups.push({ layer, edge });
      }
    }
  }

  function transformLayer(layer, time, pointerX, pointerY, cursor, reduceMotion) {
    const px = reduceMotion ? 0 : pointerX * layer.parallax;
    const py = reduceMotion ? 0 : pointerY * (layer.parallaxY ?? layer.parallax * 0.72);
    const ox = layer.pivotX + px + Math.sin(time * layer.swaySpeedX + layer.phase) * layer.swayX;
    const oy = layer.pivotY + py + Math.cos(time * layer.swaySpeedY + layer.phase * 1.3) * layer.swayY;
    const rot =
      layer.baseRot +
      Math.sin(time * layer.rotSpeed + layer.rotPhase) * layer.rotAmp +
      (reduceMotion ? 0 : pointerX * layer.pointerRot);
    const scale = 1 + Math.sin(time * layer.breathSpeed + layer.breathPhase) * layer.breathAmp;
    const cos = Math.cos(rot) * scale;
    const sin = Math.sin(rot) * scale;

    layer.ox = ox;
    layer.oy = oy;
    layer.rot = rot;
    layer.cos = cos;
    layer.sin = sin;
    layer.scale = scale;

    const hasCursor = !reduceMotion && cursor && cursor.power > 0.001;
    const reach = hasCursor ? cursor.reach : 0;

    for (const node of layer.nodes) {
      node.sx = ox + node.lx * cos - node.ly * sin;
      node.sy = oy + node.lx * sin + node.ly * cos;
      node.boost = 1;
      if (hasCursor) {
        const dx = node.sx - cursor.x;
        const dy = node.sy - cursor.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < reach * reach) {
          const lift = 1 - Math.sqrt(d2) / reach;
          node.boost = 1 + lift * lift * 0.95 * cursor.power;
        }
      }
    }
  }

  function blitLayer(ctx, layer, time, reduceMotion, opacity) {
    if (!layer.canvas) return;
    const glint =
      (0.9 + 0.1 * Math.sin(time * layer.glintSpeed + layer.glintPhase)) * opacity;
    ctx.save();
    ctx.translate(layer.ox, layer.oy);
    ctx.rotate(layer.rot);
    ctx.scale(layer.scale, layer.scale);
    ctx.globalAlpha = glint;
    ctx.drawImage(layer.canvas, layer.bounds.x, layer.bounds.y, layer.bounds.w, layer.bounds.h);
    ctx.restore();
  }

  function pulseBoost(ax, ay, bx, by, cursor) {
    if (!cursor || cursor.power <= 0.001) return 1;
    const mx = (ax + bx) * 0.5 - cursor.x;
    const my = (ay + by) * 0.5 - cursor.y;
    const r = cursor.reach * 1.15;
    const d2 = mx * mx + my * my;
    if (d2 >= r * r) return 1;
    const lift = 1 - Math.sqrt(d2) / r;
    return 1 + lift * lift * 0.65 * cursor.power;
  }

  function drawPulses(ctx, groups, time, cursor, opacity) {
    for (let g = 0; g < groups.length; g += 1) {
      const group = groups[g];
      const a = group.layer.nodes[group.edge.a];
      const b = group.layer.nodes[group.edge.b];
      const dx = b.sx - a.sx;
      const dy = b.sy - a.sy;
      const boost = pulseBoost(a.sx, a.sy, b.sx, b.sy, cursor);
      const sprite = group.edge.sprite;
      const pulses = group.edge.pulses;

      for (let p = 0; p < pulses.length; p += 1) {
        const pulse = pulses[p];
        let progress = (time * pulse.speed * pulse.dir + pulse.offset) % 1;
        if (progress < 0) progress += 1;
        const envelope = Math.sin(Math.PI * progress);
        if (envelope <= 0.015) continue;

        const alpha = Math.min(1, pulse.alpha * Math.pow(envelope, 1.2) * boost * opacity);
        const size = pulse.size;
        ctx.globalAlpha = alpha;
        ctx.drawImage(
          sprite,
          a.sx + dx * progress - size * 0.5,
          a.sy + dy * progress - size * 0.5,
          size,
          size,
        );
      }
    }
  }

  function drawNodes(ctx, time, cursor, reduceMotion, opacity) {
    /* Extra halo on selected nodes near the pointer or finger. */
    if (!reduceMotion) {
      for (let l = 0; l < nodeLayers.length; l += 1) {
        const nodes = nodeLayers[l].nodes;
        for (let n = 0; n < nodes.length; n += 1) {
          const node = nodes[n];
          if (!node.visible || !node.selected || !node.glow || node.boost <= 1.02) continue;

          const extra = node.boost - 1;
          const size = node.halo * (1 + 0.2 * extra);
          ctx.globalAlpha = Math.min(1, node.alpha * 0.9 * extra * opacity);
          ctx.drawImage(node.glow, node.sx - size * 0.5, node.sy - size * 0.5, size, size);
        }
      }
    }

    /* Crisp cores are batched into one fill per colour. */
    const passes = [
      { tint: 'white', selected: true, alpha: 0.86, color: COLORS.white },
      { tint: 'cyan', selected: false, alpha: 0.56, color: COLORS.cyan },
      { tint: 'ice', selected: false, alpha: 0.56, color: COLORS.ice },
      { tint: 'blue', selected: false, alpha: 0.56, color: COLORS.blue },
    ];

    for (let p = 0; p < passes.length; p += 1) {
      const pass = passes[p];
      let any = false;
      ctx.beginPath();
      for (let l = 0; l < nodeLayers.length; l += 1) {
        const nodes = nodeLayers[l].nodes;
        for (let n = 0; n < nodes.length; n += 1) {
          const node = nodes[n];
          if (!node.visible) continue;
          if (pass.selected) {
            if (!node.selected) continue;
          } else if (node.selected || node.tint !== pass.tint) {
            continue;
          }
          const radius = node.size * 0.5;
          ctx.moveTo(node.sx + radius, node.sy);
          ctx.arc(node.sx, node.sy, radius, 0, TAU);
          any = true;
        }
      }
      if (!any) continue;
      ctx.globalAlpha = (0.88 + 0.12 * Math.sin(time * 0.6 + p * 1.7)) * opacity;
      ctx.fillStyle = rgba(pass.color, pass.alpha);
      ctx.fill();
    }
  }

  function draw(ctx, time, pointerX, pointerY, cursor = null, reduceMotion = false, opacity = 1) {
    if (!layout || !layers.length || opacity <= 0.002) return;

    /* Time comes from the frozen ambient clock under reduced motion, so
       toggling the preference preserves the current sky phase. */
    const t = time;
    const px = reduceMotion ? 0 : clamp(pointerX, -1, 1);
    const py = reduceMotion ? 0 : clamp(pointerY, -1, 1);
    const fade = clamp(opacity, 0, 1);

    for (const layer of layers) transformLayer(layer, t, px, py, cursor, reduceMotion);
    if (floorLayer) transformLayer(floorLayer, t, px, py, cursor, reduceMotion);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingEnabled = true;

    if (floorLayer) {
      const floorTop = layout.reflectionEnd + Math.max(3, layout.radius * 0.02);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, floorTop, width, Math.max(0, height - floorTop));
      ctx.clip();
      blitLayer(ctx, floorLayer, t, reduceMotion, fade);
      drawPulses(ctx, floorPulseGroups, t, cursor, fade);
      ctx.restore();
    }

    for (const layer of layers) blitLayer(ctx, layer, t, reduceMotion, fade);
    drawPulses(ctx, pulseGroups, t, cursor, fade);
    drawNodes(ctx, t, cursor, reduceMotion, fade);

    ctx.restore();
  }

  return { resize, draw };
}
