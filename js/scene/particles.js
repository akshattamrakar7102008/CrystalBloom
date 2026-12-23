import { createRng, wrap01 } from '../core/random.js';
import { samplePoint } from './field.js';
import {
  crystalSprite,
  dotSprite,
  flareSprite,
  glowSprite,
  starSprite,
} from './sprites.js';

const TAU = Math.PI * 2;

function buildBokeh(quality) {
  const rng = createRng(0xb04ce4);
  const count = quality.bokeh;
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

function buildDust(quality) {
  const rng = createRng(0xd057f1e);
  const count = quality.dust;
  const particles = [];

  for (let i = 0; i < count; i += 1) {
    const point = samplePoint(rng, { ambientWeight: 0.16, stageStrength: 0.94 });

    particles.push({
      x: point.x,
      y: point.y,
      vx: (rng() - 0.5) * 0.003,
      vy: (rng() - 0.5) * 0.0016 - 0.0002,
      size: 2.2 + Math.pow(rng(), 2.3) * 4.0,
      alpha: 0.32 + Math.pow(rng(), 1.2) * 0.58,
      speed: 0.75 + rng() * 1.85,
      phase: rng() * TAU,
      sway: 2.5 + rng() * 7.5,
      swaySpeed: 0.2 + rng() * 0.35,
      depth: 0.2 + rng() * 0.75,
      sprite: dotSprite(point.tintKey),
    });
  }

  return particles;
}

function buildStars(quality) {
  const rng = createRng(0x57a25);
  const count = quality.stars;
  const particles = [];

  for (let i = 0; i < count; i += 1) {
    const point = samplePoint(rng, { ambientWeight: 0.14, stageStrength: 0.85 });
    const warm = point.tintKey === 'amber' || point.tintKey === 'warm';
    const size = Math.max(
      5.6,
      quality.scale * (7.2 + Math.pow(rng(), 2.3) * 20.5),
    );
    const hasFlare = rng() < (warm ? 0.42 : 0.24);

    particles.push({
      x: point.x,
      y: point.y,
      size,
      alpha: 0.68 + Math.pow(rng(), 0.8) * 0.32,
      speed: 0.55 + rng() * 1.65,
      phase: rng() * TAU,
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

function buildCrystals(quality) {
  const rng = createRng(0xc0ffee);
  const count = quality.crystals;
  const particles = [];
  const tints = ['ice', 'ice', 'blue', 'lavender'];

  for (let i = 0; i < count; i += 1) {
    const point = samplePoint(rng, { ambientWeight: 0.09, stageStrength: 0.97 });
    const tint = tints[Math.floor(rng() * tints.length)];
    const variant = Math.floor(rng() * 3);

    particles.push({
      x: point.x,
      y: point.y,
      size: Math.max(12, quality.scale * (19 + Math.pow(rng(), 1.55) * 28)),
      alpha: 0.55 + rng() * 0.4,
      speed: 0.7 + rng() * 1.1,
      phase: rng() * TAU,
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
 * and slowly turning crystal sparkles. Everything composites additively.
 */
export function createParticleLayer() {
  let width = 0;
  let height = 0;
  let bokeh = [];
  let dust = [];
  let stars = [];
  let crystals = [];

  function resize(nextWidth, nextHeight, quality) {
    width = nextWidth;
    height = nextHeight;
    bokeh = buildBokeh(quality);
    dust = buildDust(quality);
    stars = buildStars(quality);
    crystals = buildCrystals(quality);
  }

  function drawBokeh(ctx, time, pointerX, pointerY) {
    for (const particle of bokeh) {
      const x =
        particle.x * width +
        Math.sin(time * particle.swaySpeed + particle.phase) * particle.swayX +
        pointerX * 20 * particle.depth;
      const y =
        particle.y * height +
        Math.cos(time * particle.swaySpeed * 0.83 + particle.phase * 1.3) *
          particle.swayY +
        pointerY * 15 * particle.depth;
      const pulse = 0.82 + 0.18 * Math.sin(time * particle.pulseSpeed + particle.phase * 0.7);

      ctx.globalAlpha = particle.alpha * pulse;
      ctx.drawImage(
        particle.sprite,
        x - particle.size / 2,
        y - particle.size / 2,
        particle.size,
        particle.size,
      );
    }
  }

  function drawDust(ctx, time, pointerX, pointerY) {
    for (const particle of dust) {
      const nx = wrap01(
        particle.x + time * particle.vx + (pointerX * 11 * particle.depth) / width,
      );
      const ny = wrap01(
        particle.y + time * particle.vy + (pointerY * 8 * particle.depth) / height,
      );
      const x =
        nx * width +
        Math.sin(time * particle.swaySpeed + particle.phase) * particle.sway;
      const y =
        ny * height +
        Math.cos(time * particle.swaySpeed * 0.82 + particle.phase * 1.4) *
          particle.sway *
          0.7;
      const edgeFade = Math.min(
        1,
        nx * 34,
        (1 - nx) * 34,
        ny * 34,
        (1 - ny) * 34,
      );
      if (edgeFade <= 0) continue;

      const wave = 0.5 + 0.5 * Math.sin(time * particle.speed + particle.phase);
      const twinkle = 0.3 + 0.7 * Math.pow(wave, 1.6);
      const alpha = Math.min(1, particle.alpha * twinkle * edgeFade);

      ctx.globalAlpha = alpha;
      ctx.drawImage(
        particle.sprite,
        x - particle.size / 2,
        y - particle.size / 2,
        particle.size,
        particle.size,
      );
    }
  }

  function drawStars(ctx, time, pointerX, pointerY) {
    for (const particle of stars) {
      const x =
        particle.x * width +
        Math.sin(time * particle.swaySpeed + particle.phase * 0.6) * particle.sway +
        pointerX * 16 * particle.depth;
      const y =
        particle.y * height +
        Math.cos(time * particle.swaySpeed * 0.84 + particle.phase) *
          particle.sway *
          0.7 +
        pointerY * 12 * particle.depth;
      const wave = 0.5 + 0.5 * Math.sin(time * particle.speed + particle.phase);
      const twinkle = 0.4 + 0.6 * Math.pow(wave, 2);

      if (particle.flareSize > 0) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(particle.flareRot + Math.sin(time * 0.06 + particle.phase * 0.3) * 0.045);
        ctx.globalAlpha = Math.min(1, particle.flareAlpha * (0.35 + 0.65 * twinkle));
        const flareSize = particle.flareSize * (0.92 + 0.08 * twinkle);
        ctx.drawImage(
          particle.flare,
          -flareSize / 2,
          -flareSize / 2,
          flareSize,
          flareSize,
        );
        ctx.restore();
      }

      ctx.globalAlpha = Math.min(1, particle.alpha * twinkle);
      ctx.drawImage(
        particle.sprite,
        x - particle.size / 2,
        y - particle.size / 2,
        particle.size,
        particle.size,
      );
    }
  }

  function drawCrystals(ctx, time, pointerX, pointerY) {
    for (const particle of crystals) {
      const x =
        particle.x * width +
        Math.sin(time * 0.11 + particle.phase) * particle.sway +
        pointerX * 22 * particle.depth;
      const y =
        particle.y * height +
        Math.cos(time * 0.09 + particle.phase * 1.2) * particle.sway * 0.75 +
        pointerY * 16 * particle.depth;
      const rotation =
        particle.rotation +
        Math.sin(time * particle.wobbleSpeed + particle.phase * 0.23) * particle.wobble;
      const wave = 0.5 + 0.5 * Math.sin(time * particle.speed + particle.phase);
      const pulse = 0.58 + 0.42 * Math.pow(wave, 1.5);
      const size = particle.size;

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rotation);
      ctx.globalAlpha = Math.min(1, particle.alpha * pulse);
      ctx.drawImage(particle.sprite, -size / 2, -size / 2, size, size);
      ctx.restore();
    }
  }

  function draw(ctx, time, pointerX, pointerY) {
    if (!width || !height) return;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    drawBokeh(ctx, time, pointerX, pointerY);
    drawDust(ctx, time, pointerX, pointerY);
    drawStars(ctx, time, pointerX, pointerY);
    drawCrystals(ctx, time, pointerX, pointerY);
    ctx.restore();
  }

  return { resize, draw };
}
