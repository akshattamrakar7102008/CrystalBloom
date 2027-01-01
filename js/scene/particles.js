import { clamp, createRng, wrap01 } from '../core/random.js?v=9';
import { samplePoint } from './field.js?v=10';
import { COLORS, rgba } from './palette.js?v=10';
import {
  crystalSprite,
  dotSprite,
  flareSprite,
  glowSprite,
  starSprite,
} from './sprites.js?v=12';

const TAU = Math.PI * 2;
const MAX_LINKS_PER_NODE = 2;
const LINK_TINTS = ['ice', 'ice', 'blue', 'lavender', 'white'];

/** Random drift vector: every mote gets its own speed and heading. */
function driftVelocity(rng, speedMin, speedMax, verticalBias = 0) {
  const speed = speedMin + Math.pow(rng(), 1.5) * (speedMax - speedMin);
  const angle = rng() * TAU;
  return {
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed * 0.72 + verticalBias,
  };
}

function buildBokeh(quality, density = 1) {
  const rng = createRng(0xb04ce4);
  const count =
    density === 1 ? quality.bokeh : Math.max(1, Math.round(quality.bokeh * density));
  const particles = [];

  for (let i = 0; i < count; i += 1) {
    const point = samplePoint(rng, { ambientWeight: 0.24, stageStrength: 0.9 });
    let tint = 'blue';

    if (point.tintKey === 'amber' || point.tintKey === 'warm') tint = 'amber';
    else if (point.tintKey === 'lavender') tint = 'lavender';
    else if (point.tintKey === 'ice') tint = rng() < 0.55 ? 'blue' : 'ice';
    else if (point.tintKey === 'blue') tint = rng() < 0.62 ? 'deepBlue' : 'blue';

    particles.push({
      x: point.x,
      y: point.y,
      size: quality.scale * (48 + Math.pow(rng(), 1.65) * 96),
      alpha: 0.018 + rng() * 0.042,
      phase: rng() * TAU,
      swayX: quality.scale * (10 + rng() * 24),
      swayY: quality.scale * (8 + rng() * 18),
      swaySpeed: 0.035 + rng() * 0.075,
      pulseSpeed: 0.15 + rng() * 0.2,
      depth: 0.25 + rng() * 0.6,
      sprite: glowSprite(tint),
    });
  }

  return particles;
}

function buildDust(quality, density = 1) {
  const rng = createRng(0xd057f1e);
  const count =
    density === 1 ? quality.dust : Math.max(1, Math.round(quality.dust * density));
  const particles = [];

  for (let i = 0; i < count; i += 1) {
    const point = samplePoint(rng, { ambientWeight: 0.16, stageStrength: 0.94 });
    const drift = driftVelocity(rng, 0.0007, 0.0042, -0.00018);

    particles.push({
      x: point.x,
      y: point.y,
      vx: drift.vx,
      vy: drift.vy,
      size: 2.2 + Math.pow(rng(), 2.3) * 4.0,
      alpha: 0.32 + Math.pow(rng(), 1.2) * 0.58,
      speed: 0.62 + rng() * 2.1,
      phase: rng() * TAU,
      harmonic: 0.28 + rng() * 0.2,
      harmonicPhase: rng() * TAU,
      twinkleFloor: 0.2 + rng() * 0.22,
      twinkleSharp: 1.2 + rng() * 1.5,
      sway: 2.5 + rng() * 7.5,
      swaySpeed: 0.18 + rng() * 0.4,
      depth: 0.2 + rng() * 0.75,
      sprite: dotSprite(point.tintKey),
    });
  }

  return particles;
}

/** Brighter motes that occasionally stitch together into faint constellations. */
function buildLinks(quality, density = 1) {
  const rng = createRng(0x11f2a7);
  const count =
    density === 1
      ? Math.max(20, Math.round(62 * quality.areaFactor))
      : Math.max(4, Math.round(62 * quality.areaFactor * density));
  const nodes = [];

  for (let i = 0; i < count; i += 1) {
    const point = samplePoint(rng, { ambientWeight: 0.34, stageStrength: 1 });
    const depth = 0.3 + rng() * 0.65;
    const drift = driftVelocity(rng, 0.0006, 0.003, -0.00012);
    const tint = LINK_TINTS[Math.floor(rng() * LINK_TINTS.length)];

    nodes.push({
      x: point.x,
      y: point.y,
      vx: drift.vx * (0.7 + depth * 0.5),
      vy: drift.vy * (0.7 + depth * 0.5),
      size: (5.2 + Math.pow(rng(), 1.9) * 5.6) * quality.scale,
      alpha: 0.44 + rng() * 0.34,
      speed: 0.4 + rng() * 1.2,
      phase: rng() * TAU,
      harmonicPhase: rng() * TAU,
      sway: (1.6 + rng() * 4.2) * quality.scale,
      swaySpeed: 0.08 + rng() * 0.13,
      depth,
      tint,
      color: COLORS[tint === 'white' ? 'ice' : tint],
      sprite: dotSprite(tint),
      /* Reused scratch values for the current frame. */
      px: 0,
      py: 0,
      pa: 0,
    });
  }

  return nodes;
}

function buildStars(quality, density = 1) {
  const rng = createRng(0x57a25);
  const count =
    density === 1 ? quality.stars : Math.max(1, Math.round(quality.stars * density));
  const particles = [];

  for (let i = 0; i < count; i += 1) {
    const point = samplePoint(rng, { ambientWeight: 0.14, stageStrength: 0.85 });
    const warm = point.tintKey === 'amber' || point.tintKey === 'warm';
    const size = Math.max(
      5.6,
      quality.scale * (7.2 + Math.pow(rng(), 2.3) * 20.5),
    );
    const hasFlare = rng() < (warm ? 0.42 : 0.24);
    const surgeRoll = rng();

    particles.push({
      x: point.x,
      y: point.y,
      size,
      alpha: 0.62 + Math.pow(rng(), 0.8) * 0.36,
      speed: 0.42 + rng() * 1.9,
      phase: rng() * TAU,
      harmonic: 0.2 + rng() * 0.26,
      harmonicPhase: rng() * TAU,
      twinkleFloor: 0.16 + rng() * 0.3,
      twinkleSharp: 1.3 + rng() * 2,
      surge: surgeRoll < 0.3 ? 0.16 + rng() * 0.24 : 0,
      sway: 1.5 + rng() * 3.5,
      swaySpeed: 0.08 + rng() * 0.12,
      depth: 0.4 + rng() * 0.6,
      flareSize: hasFlare ? size * (1.55 + rng() * 1.65) : 0,
      flareAlpha: hasFlare ? 0.18 + rng() * 0.28 : 0,
      flareRot: (rng() - 0.5) * 0.55 + (rng() < 0.16 ? Math.PI / 4 : 0),
      flare: hasFlare ? flareSprite(point.tintKey) : null,
      sprite: starSprite(point.tintKey),
    });
  }

  return particles;
}

function buildCrystals(quality, density = 1) {
  const rng = createRng(0xc0ffee);
  const count =
    density === 1 ? quality.crystals : Math.max(1, Math.round(quality.crystals * density));
  const particles = [];
  const tints = ['ice', 'ice', 'blue', 'lavender'];

  for (let i = 0; i < count; i += 1) {
    const point = samplePoint(rng, { ambientWeight: 0.09, stageStrength: 0.97 });
    const tint = tints[Math.floor(rng() * tints.length)];
    const variant = Math.floor(rng() * 3);
    const drift = driftVelocity(rng, 0.0004, 0.0015, -0.00008);

    particles.push({
      x: point.x,
      y: point.y,
      vx: drift.vx,
      vy: drift.vy,
      size: Math.max(12, quality.scale * (19 + Math.pow(rng(), 1.55) * 28)),
      alpha: 0.55 + rng() * 0.4,
      speed: 0.7 + rng() * 1.1,
      phase: rng() * TAU,
      harmonicPhase: rng() * TAU,
      rotation: rng() * TAU,
      wobble: 0.12 + rng() * 0.28,
      wobbleSpeed: 0.1 + rng() * 0.13,
      sway: 4 + rng() * 8,
      depth: 0.55 + rng() * 0.45,
      sprite: crystalSprite(variant, tint),
    });
  }

  return particles;
}

/**
 * Living layer: soft nebula bokeh, drifting star dust, twinkling hero stars,
 * slowly turning crystal sparkles, and dynamic constellation threads between
 * nearby motes. Everything composites additively.
 */
export function createParticleLayer() {
  let width = 0;
  let height = 0;
  let bokeh = [];
  let dust = [];
  let links = [];
  let stars = [];
  let crystals = [];

  let linkDist = 120;
  let linkWidth = 0.8;
  let linkNearestA = null;
  let linkNearestB = null;
  let linkDegree = null;
  let lastQuality = null;
  /* M11-B: derived visual settings; every multiplier is neutral at 1. */
  const visual = { density: 1, size: 1, speed: 1, sparkle: 1 };

  /* Shared scratch output for the cursor response, keeping the frame loop allocation-free. */
  let offsetX = 0;
  let offsetY = 0;

  function buildParticles() {
    if (!lastQuality) return;
    bokeh = buildBokeh(lastQuality, visual.density);
    dust = buildDust(lastQuality, visual.density);
    links = buildLinks(lastQuality, visual.density);
    stars = buildStars(lastQuality, visual.density);
    crystals = buildCrystals(lastQuality, visual.density);

    linkDist = clamp(Math.min(width, height) * 0.13, 78, 136);
    linkWidth = clamp(Math.min(width, height) / 860, 0.62, 1.05);
    linkNearestA = new Int16Array(links.length);
    linkNearestB = new Int16Array(links.length);
    linkDegree = new Uint8Array(links.length);
  }

  function setVisualParams(params) {
    const next = params.particles;
    const densityChanged = next.density !== visual.density;
    const changed =
      densityChanged ||
      next.size !== visual.size ||
      next.speed !== visual.speed ||
      next.sparkle !== visual.sparkle;
    visual.density = next.density;
    visual.size = next.size;
    visual.speed = next.speed;
    visual.sparkle = next.sparkle;
    if (densityChanged && width > 0) buildParticles();
    return changed;
  }

  function resize(nextWidth, nextHeight, quality) {
    width = nextWidth;
    height = nextHeight;
    lastQuality = quality;
    buildParticles();
  }

  /**
   * Gentle attraction with a hint of swirl for particles inside the cursor's
   * reach. The result is written to offsetX / offsetY.
   */
  function cursorOffset(x, y, cursor) {
    offsetX = 0;
    offsetY = 0;
    if (!cursor || cursor.power <= 0.001) return;

    const dx = cursor.x - x;
    const dy = cursor.y - y;
    const reach = cursor.reach;
    const d2 = dx * dx + dy * dy;
    if (d2 >= reach * reach || d2 < 0.0004) return;

    const d = Math.sqrt(d2);
    const falloff = 1 - d / reach;
    const pull = falloff * falloff * cursor.power * cursor.pull;
    const toward = pull / d;
    const swirl = toward * 0.3;
    offsetX = dx * toward - dy * swirl;
    offsetY = dy * toward + dx * swirl;
  }

  function drawBokeh(ctx, time, pointerX, pointerY, opacity, reactive = null) {
    const rOn = Boolean(reactive && reactive.active);
    const rBass = rOn ? reactive.bass : 0;
    const rMid = rOn ? reactive.mid : 0;
    const rIntensity = rOn ? reactive.intensity : 0;
    const rPulse = rOn ? reactive.pulse : 0;
    const t = time * visual.speed;
    const flow = t + rBass * 0.25 + rPulse * 0.11;
    const energy = 1 + 0.16 * rBass + 0.11 * rPulse;
    const glow = 1 + 0.33 * rIntensity + 0.18 * rMid + 0.11 * rBass;
    const sizeMul = visual.size;
    for (const particle of bokeh) {
      const a = flow * particle.swaySpeed + particle.phase;
      const b = a * 0.83 + particle.phase * 0.3;
      const x =
        particle.x * width +
        (Math.sin(a) + Math.sin(a * 0.43 + 1.7) * 0.42) * particle.swayX * energy +
        pointerX * 34 * particle.depth;
      const y =
        particle.y * height +
        (Math.cos(b) + Math.sin(b * 0.47 + 1.1) * 0.4) * particle.swayY * energy +
        pointerY * 23 * particle.depth;
      const pulse =
        0.8 +
        0.14 * Math.sin(t * particle.pulseSpeed + particle.phase * 0.7) +
        0.06 * Math.sin(t * particle.pulseSpeed * 0.53 + particle.phase * 1.9);

      ctx.globalAlpha = Math.min(1, particle.alpha * pulse * opacity * glow);
      const size = particle.size * sizeMul;
      ctx.drawImage(particle.sprite, x - size / 2, y - size / 2, size, size);
    }
  }

  function drawDust(ctx, time, pointerX, pointerY, cursor, opacity, reactive = null) {
    const rOn = Boolean(reactive && reactive.active);
    const rBass = rOn ? reactive.bass : 0;
    const rHigh = rOn ? reactive.high : 0;
    const rSparkle = rOn ? reactive.sparkle : 0;
    const rIntensity = rOn ? reactive.intensity : 0;
    const rPulse = rOn ? reactive.pulse : 0;
    const t = time * visual.speed;
    const flow = t + rBass * 0.34 + rPulse * 0.16;
    const energy = 1 + 0.2 * rBass + 0.135 * rPulse;
    const glow = 1 + 0.33 * rIntensity + 0.22 * rHigh + 0.135 * rBass;
    const sparkle = visual.sparkle * (1 + 0.44 * rHigh + 0.33 * rSparkle);
    const sizeMul = visual.size;
    for (const particle of dust) {
      const nx = wrap01(
        particle.x + flow * particle.vx + (pointerX * 17 * particle.depth) / width,
      );
      const ny = wrap01(
        particle.y + flow * particle.vy + (pointerY * 12 * particle.depth) / height,
      );
      let x =
        nx * width +
        Math.sin(flow * particle.swaySpeed + particle.phase) * particle.sway * energy;
      let y =
        ny * height +
        Math.cos(flow * particle.swaySpeed * 0.82 + particle.phase * 1.4) *
          particle.sway *
          0.7 *
          energy;

      cursorOffset(x, y, cursor);
      x += offsetX;
      y += offsetY;

      const edgeFade = Math.min(
        1,
        nx * 34,
        (1 - nx) * 34,
        ny * 34,
        (1 - ny) * 34,
      );
      if (edgeFade <= 0) continue;

      const wave = 0.5 + 0.5 * Math.sin(flow * particle.speed + particle.phase);
      const second =
        0.5 + 0.5 * Math.sin(flow * particle.speed * 0.47 + particle.harmonicPhase + 1.2);
      const blend = wave * (1 - particle.harmonic) + second * particle.harmonic;
      const baseTwinkle =
        particle.twinkleFloor +
        (1 - particle.twinkleFloor) * Math.pow(blend, particle.twinkleSharp);
      const twinkle = Math.min(1, baseTwinkle * sparkle);
      const size = particle.size * sizeMul * (1 + 0.14 * rHigh + 0.08 * rPulse);
      const alpha = Math.min(1, particle.alpha * twinkle * edgeFade * opacity * glow);

      ctx.globalAlpha = alpha;
      ctx.drawImage(
        particle.sprite,
        x - size / 2,
        y - size / 2,
        size,
        size,
      );
    }
  }

  function drawLinks(ctx, time, pointerX, pointerY, cursor, opacity, reactive = null) {
    const count = links.length;
    if (!count) return;
    const rOn = Boolean(reactive && reactive.active);
    const rBass = rOn ? reactive.bass : 0;
    const rHigh = rOn ? reactive.high : 0;
    const rSparkle = rOn ? reactive.sparkle : 0;
    const rIntensity = rOn ? reactive.intensity : 0;
    const rPulse = rOn ? reactive.pulse : 0;
    const t = time * visual.speed;
    const flow = t + rBass * 0.3 + rPulse * 0.14;
    const energy = 1 + 0.18 * rBass + 0.11 * rPulse;
    const glow = 1 + 0.31 * rIntensity + 0.18 * rBass + 0.135 * rHigh;
    const sparkle = visual.sparkle * (1 + 0.39 * rHigh + 0.33 * rSparkle);
    const sizeMul = visual.size;

    /* Positions for this frame, including gentle cursor gravity. */
    for (let i = 0; i < count; i += 1) {
      const node = links[i];
      const nx = wrap01(
        node.x + flow * node.vx + (pointerX * 14 * node.depth) / width,
      );
      const ny = wrap01(
        node.y + flow * node.vy + (pointerY * 10 * node.depth) / height,
      );
      let x =
        nx * width +
        Math.sin(flow * node.swaySpeed + node.phase) * node.sway * energy;
      let y =
        ny * height +
        Math.cos(flow * node.swaySpeed * 0.8 + node.phase * 1.3) *
          node.sway *
          0.7 *
          energy;

      cursorOffset(x, y, cursor);
      x += offsetX;
      y += offsetY;

      node.px = x;
      node.py = y;
      node.pa = Math.min(1, nx * 30, (1 - nx) * 30, ny * 30, (1 - ny) * 30);
    }

    /* Two nearest neighbours per mote is plenty for a calm sky. */
    linkNearestA.fill(-1);
    linkNearestB.fill(-1);
    linkDegree.fill(0);

    const maxD2 = linkDist * linkDist;
    for (let i = 0; i < count; i += 1) {
      const a = links[i];
      let bestD = maxD2;
      let secondD = maxD2;
      let best = -1;
      let second = -1;

      for (let j = i + 1; j < count; j += 1) {
        const b = links[j];
        const dx = a.px - b.px;
        const dy = a.py - b.py;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD) {
          secondD = bestD;
          second = best;
          bestD = d2;
          best = j;
        } else if (d2 < secondD) {
          secondD = d2;
          second = j;
        }
      }

      linkNearestA[i] = best;
      linkNearestB[i] = second;
    }

    /* Delicate glowing threads, capped per node so lines never pile up. */
    ctx.lineCap = 'round';
    const hasCursor = cursor && cursor.power > 0.001;

    for (let i = 0; i < count; i += 1) {
      const a = links[i];
      for (let slot = 0; slot < 2; slot += 1) {
        const j = slot === 0 ? linkNearestA[i] : linkNearestB[i];
        if (j < 0) continue;
        if (linkDegree[i] >= MAX_LINKS_PER_NODE || linkDegree[j] >= MAX_LINKS_PER_NODE) {
          continue;
        }

        const b = links[j];
        const dx = a.px - b.px;
        const dy = a.py - b.py;
        const d2 = dx * dx + dy * dy;
        if (d2 >= maxD2) continue;

        const fade = Math.min(a.pa, b.pa);
        if (fade <= 0.01) continue;

        linkDegree[i] += 1;
        linkDegree[j] += 1;

        const closeness = 1 - Math.sqrt(d2) / linkDist;
        const shimmer =
          0.72 +
          0.28 * Math.sin(t * (0.9 + 0.12 * rSparkle) + a.phase + b.phase);
        let alpha = Math.pow(closeness, 1.3) * fade * shimmer * 0.64 * glow;

        if (hasCursor) {
          const mx = (a.px + b.px) * 0.5 - cursor.x;
          const my = (a.py + b.py) * 0.5 - cursor.y;
          const m2 = mx * mx + my * my;
          const r = cursor.reach;
          if (m2 < r * r) {
            const lift = 1 - Math.sqrt(m2) / r;
            alpha *= 1 + lift * 0.85 * cursor.power;
          }
        }
        if (alpha < 0.016) continue;

        const color = a.tint === 'white' ? b.color : a.color;
        ctx.beginPath();
        ctx.moveTo(a.px, a.py);
        ctx.lineTo(b.px, b.py);
        ctx.strokeStyle = rgba(color, Math.min(0.6, alpha * 0.3) * opacity);
        ctx.lineWidth = linkWidth * 3 * (1 + 0.21 * rIntensity + 0.14 * rPulse);
        ctx.stroke();
        ctx.strokeStyle = rgba(color, Math.min(0.78, alpha) * opacity);
        ctx.lineWidth = linkWidth * (1 + 0.095 * rHigh);
        ctx.stroke();
      }
    }

    /* The motes themselves. */
    for (let i = 0; i < count; i += 1) {
      const node = links[i];
      if (node.pa <= 0.01) continue;

      const wave = 0.5 + 0.5 * Math.sin(flow * node.speed + node.phase);
      const second =
        0.5 + 0.5 * Math.sin(flow * node.speed * 0.43 + node.harmonicPhase + 0.9);
      const twinkle = Math.min(
        1,
        (0.34 + 0.66 * Math.pow(wave * 0.68 + second * 0.32, 1.5)) * sparkle,
      );
      const size = node.size * sizeMul * (1 + 0.115 * rHigh + 0.07 * rPulse);

      ctx.globalAlpha = Math.min(
        1,
        node.alpha * node.pa * twinkle * opacity * (1 + 0.28 * rIntensity + 0.14 * rHigh),
      );
      ctx.drawImage(
        node.sprite,
        node.px - size / 2,
        node.py - size / 2,
        size,
        size,
      );
    }
  }

  function drawStars(ctx, time, pointerX, pointerY, opacity, reactive = null) {
    const rOn = Boolean(reactive && reactive.active);
    const rBass = rOn ? reactive.bass : 0;
    const rHigh = rOn ? reactive.high : 0;
    const rSparkle = rOn ? reactive.sparkle : 0;
    const rIntensity = rOn ? reactive.intensity : 0;
    const rPulse = rOn ? reactive.pulse : 0;
    const t = time * visual.speed;
    const flow = t + rBass * 0.23 + rPulse * 0.11;
    const energy = 1 + 0.16 * rBass + 0.11 * rPulse;
    const glow = 1 + 0.33 * rIntensity + 0.24 * rHigh + 0.135 * rBass;
    const sparkle = visual.sparkle * (1 + 0.44 * rHigh + 0.38 * rSparkle);
    const sizeMul = visual.size;
    for (const particle of stars) {
      const x =
        particle.x * width +
        Math.sin(flow * particle.swaySpeed + particle.phase * 0.6) *
          particle.sway *
          energy +
        pointerX * 25 * particle.depth;
      const y =
        particle.y * height +
        Math.cos(flow * particle.swaySpeed * 0.84 + particle.phase) *
          particle.sway *
          0.7 *
          energy +
        pointerY * 18 * particle.depth;

      /* Layered harmonics + slower floor give each star its own rhythm. */
      const w1 = 0.5 + 0.5 * Math.sin(flow * particle.speed + particle.phase);
      const w2 =
        0.5 + 0.5 * Math.sin(flow * particle.speed * 0.43 + particle.harmonicPhase + 1.3);
      const wave = w1 * (1 - particle.harmonic) + w2 * particle.harmonic;
      let twinkle =
        particle.twinkleFloor +
        (1 - particle.twinkleFloor) * Math.pow(wave, particle.twinkleSharp);
      if (particle.surge > 0) {
        twinkle += Math.pow(w1, 7) * particle.surge * (0.4 + 0.6 * wave);
      }
      twinkle = Math.min(1, twinkle * sparkle);
      const starSize = particle.size * sizeMul * (1 + 0.16 * rHigh + 0.07 * rPulse);

      if (particle.flareSize > 0) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(particle.flareRot + Math.sin(t * 0.06 + particle.phase * 0.3) * 0.045);
        ctx.globalAlpha = Math.min(
          1,
          particle.flareAlpha * (0.3 + 0.7 * twinkle) * opacity * (glow + 0.29 * rSparkle),
        );
        const flareSize =
          particle.flareSize *
          sizeMul *
          (0.9 + 0.1 * twinkle) *
          (1 + 0.14 * rSparkle + 0.09 * rPulse);
        ctx.drawImage(
          particle.flare,
          -flareSize / 2,
          -flareSize / 2,
          flareSize,
          flareSize,
        );
        ctx.restore();
      }

      ctx.globalAlpha = Math.min(1, particle.alpha * twinkle * opacity * glow);
      ctx.drawImage(
        particle.sprite,
        x - starSize / 2,
        y - starSize / 2,
        starSize,
        starSize,
      );
    }
  }

  function drawCrystals(ctx, time, pointerX, pointerY, opacity, reactive = null) {
    const rOn = Boolean(reactive && reactive.active);
    const rBass = rOn ? reactive.bass : 0;
    const rHigh = rOn ? reactive.high : 0;
    const rSparkle = rOn ? reactive.sparkle : 0;
    const rIntensity = rOn ? reactive.intensity : 0;
    const rPulse = rOn ? reactive.pulse : 0;
    const t = time * visual.speed;
    const flow = t + rBass * 0.3 + rPulse * 0.14;
    const energy = 1 + 0.18 * rBass + 0.11 * rPulse;
    const glow = 1 + 0.31 * rIntensity + 0.22 * rHigh + 0.135 * rBass;
    const sparkle = visual.sparkle * (1 + 0.36 * rHigh + 0.31 * rSparkle);
    const sizeMul = visual.size;
    for (const particle of crystals) {
      const nx = wrap01(
        particle.x + flow * particle.vx + (pointerX * 30 * particle.depth) / width,
      );
      const ny = wrap01(
        particle.y + flow * particle.vy + (pointerY * 22 * particle.depth) / height,
      );
      const edgeFade = Math.min(1, nx * 26, (1 - nx) * 26, ny * 26, (1 - ny) * 26);
      if (edgeFade <= 0) continue;

      const x =
        nx * width +
        Math.sin(flow * 0.11 + particle.phase) * particle.sway * energy;
      const y =
        ny * height +
        Math.cos(flow * 0.09 + particle.phase * 1.2) * particle.sway * 0.75 * energy;
      const rotation =
        particle.rotation +
        Math.sin(flow * particle.wobbleSpeed + particle.phase * 0.23) *
          particle.wobble *
          (1 + 0.175 * rBass);
      const wave = 0.5 + 0.5 * Math.sin(flow * particle.speed + particle.phase);
      const second =
        0.5 + 0.5 * Math.sin(flow * particle.speed * 0.47 + particle.harmonicPhase + 1.1);
      const pulse = Math.min(
        1,
        (0.5 + 0.5 * Math.pow(wave * 0.72 + second * 0.28, 1.5)) * sparkle,
      );
      const size = particle.size * sizeMul * (1 + 0.115 * rHigh + 0.07 * rPulse);

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rotation);
      ctx.globalAlpha = Math.min(1, particle.alpha * pulse * edgeFade * opacity * glow);
      ctx.drawImage(particle.sprite, -size / 2, -size / 2, size, size);
      ctx.restore();
    }
  }

  function draw(
    ctx,
    time,
    pointerX,
    pointerY,
    cursor = null,
    opacity = 1,
    reactive = null,
  ) {
    if (!width || !height || opacity <= 0.002) return;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    drawBokeh(ctx, time, pointerX, pointerY, opacity, reactive);
    drawDust(ctx, time, pointerX, pointerY, cursor, opacity, reactive);
    drawLinks(ctx, time, pointerX, pointerY, cursor, opacity, reactive);
    drawStars(ctx, time, pointerX, pointerY, opacity, reactive);
    drawCrystals(ctx, time, pointerX, pointerY, opacity, reactive);
    ctx.restore();
  }

  return { resize, setVisualParams, draw };
}
