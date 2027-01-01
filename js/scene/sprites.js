import { COLORS, rgba } from './palette.js?v=10';
import { bakeCanvasFilter } from './sprite-bake.js?v=3';

/**
 * Every luminous element is pre-rendered once into a small offscreen canvas.
 * The animation loop only composites these sprites, which keeps the scene
 * smooth even with thousands of live particles.
 *
 * M12-A: every factory accepts an optional colour filter. Filtered consumers
 * (graded presets) request a pre-baked variant so the animation loop blits
 * it without a per-operation canvas filter; unfiltered consumers never pass
 * one and keep the exact original sprite. Colour filters preserve alpha, so
 * a baked variant is pixel-equivalent to filtering the draw operation.
 */
const TAU = Math.PI * 2;
const cache = new Map();

function getSprite(key, factory) {
  let sprite = cache.get(key);
  if (!sprite) {
    sprite = factory();
    cache.set(key, sprite);
  }
  return sprite;
}

/* A few generations of baked variants are kept (the scene uses an
   environment filter and a flower filter simultaneously, so a single global
   generation would thrash every frame). Older generations are evicted so
   dragging a slider cannot grow the cache without bound. */
const VARIANT_MAX_GENERATIONS = 6;
const variantGenerations = new Map();

function getVariantSprite(baseKey, factory, filter) {
  if (!filter) return getSprite(baseKey, factory);
  let keys = variantGenerations.get(filter);
  if (!keys) {
    keys = [];
    variantGenerations.set(filter, keys);
    while (variantGenerations.size > VARIANT_MAX_GENERATIONS) {
      const oldest = variantGenerations.keys().next().value;
      for (const key of variantGenerations.get(oldest)) cache.delete(key);
      variantGenerations.delete(oldest);
    }
  }
  const variantKey = `${baseKey}|${filter}`;
  let sprite = cache.get(variantKey);
  if (!sprite) {
    sprite = bakeCanvasFilter(getSprite(baseKey, factory), filter);
    cache.set(variantKey, sprite);
    keys.push(variantKey);
  }
  return sprite;
}

function surface(size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

export function dotSprite(tint, filter = '') {
  return getVariantSprite(`dot:${tint}`, () => {
    const size = 48;
    const canvas = surface(size);
    const ctx = canvas.getContext('2d');
    const c = size / 2;
    const color = COLORS[tint];
    const gradient = ctx.createRadialGradient(c, c, 0, c, c, c);

    gradient.addColorStop(0, rgba(COLORS.white, 1));
    gradient.addColorStop(0.14, rgba(COLORS.white, 0.98));
    gradient.addColorStop(0.27, rgba(color, 0.9));
    gradient.addColorStop(0.5, rgba(color, 0.27));
    gradient.addColorStop(1, rgba(color, 0));

    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(c, c, c, 0, TAU);
    ctx.fill();
    return canvas;
  }, filter);
}

export function starSprite(tint, filter = '') {
  return getVariantSprite(`star:${tint}`, () => {
    const size = 128;
    const canvas = surface(size);
    const ctx = canvas.getContext('2d');
    const c = size / 2;
    const color = COLORS[tint];
    const gradient = ctx.createRadialGradient(c, c, 0, c, c, c);

    gradient.addColorStop(0, rgba(COLORS.white, 1));
    gradient.addColorStop(0.052, rgba(COLORS.white, 1));
    gradient.addColorStop(0.1, rgba(color, 0.95));
    gradient.addColorStop(0.19, rgba(color, 0.6));
    gradient.addColorStop(0.34, rgba(color, 0.23));
    gradient.addColorStop(0.58, rgba(color, 0.065));
    gradient.addColorStop(1, rgba(color, 0));

    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(c, c, c, 0, TAU);
    ctx.fill();
    return canvas;
  }, filter);
}

export function glowSprite(tint, filter = '') {
  return getVariantSprite(`glow:${tint}`, () => {
    const size = 160;
    const canvas = surface(size);
    const ctx = canvas.getContext('2d');
    const c = size / 2;
    const color = COLORS[tint];
    const gradient = ctx.createRadialGradient(c, c, 0, c, c, c);

    gradient.addColorStop(0, rgba(color, 0.68));
    gradient.addColorStop(0.18, rgba(color, 0.42));
    gradient.addColorStop(0.42, rgba(color, 0.17));
    gradient.addColorStop(0.7, rgba(color, 0.052));
    gradient.addColorStop(1, rgba(color, 0));

    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(c, c, c, 0, TAU);
    ctx.fill();
    return canvas;
  }, filter);
}

function drawFlareRay(ctx, angle, length, halfWidth, alpha, tint) {
  const color = COLORS[tint];
  ctx.save();
  ctx.rotate(angle);

  const gradient = ctx.createLinearGradient(-length, 0, length, 0);
  gradient.addColorStop(0, rgba(color, 0));
  gradient.addColorStop(0.26, rgba(color, alpha * 0.18));
  gradient.addColorStop(0.45, rgba(COLORS.white, alpha * 0.72));
  gradient.addColorStop(0.5, rgba(COLORS.white, alpha));
  gradient.addColorStop(0.55, rgba(COLORS.white, alpha * 0.72));
  gradient.addColorStop(0.74, rgba(color, alpha * 0.18));
  gradient.addColorStop(1, rgba(color, 0));

  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.moveTo(-length, 0);
  ctx.quadraticCurveTo(0, -halfWidth * 1.5, length, 0);
  ctx.quadraticCurveTo(0, halfWidth * 1.5, -length, 0);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function flareSprite(tint, filter = '') {
  return getVariantSprite(`flare:${tint}`, () => {
    const size = 192;
    const canvas = surface(size);
    const ctx = canvas.getContext('2d');
    const c = size / 2;
    const color = COLORS[tint];

    ctx.translate(c, c);

    const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, 66);
    halo.addColorStop(0, rgba(COLORS.white, 0.24));
    halo.addColorStop(0.24, rgba(color, 0.16));
    halo.addColorStop(0.55, rgba(color, 0.055));
    halo.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, 66, 0, TAU);
    ctx.fill();

    ctx.globalCompositeOperation = 'lighter';
    drawFlareRay(ctx, 0, 92, 2.6, 0.78, tint);
    drawFlareRay(ctx, Math.PI / 2, 92, 2.6, 0.78, tint);
    drawFlareRay(ctx, Math.PI / 4, 40, 1.5, 0.38, tint);
    drawFlareRay(ctx, -Math.PI / 4, 40, 1.5, 0.38, tint);

    return canvas;
  }, filter);
}

function drawCrystalRay(ctx, { length, width, alpha = 1, start = 0 }, tint) {
  const color = COLORS[tint];
  const gradient = ctx.createLinearGradient(start, 0, start + length, 0);

  gradient.addColorStop(0, rgba(COLORS.white, 0.96 * alpha));
  gradient.addColorStop(0.34, rgba(color, 0.93 * alpha));
  gradient.addColorStop(0.76, rgba(color, 0.55 * alpha));
  gradient.addColorStop(1, rgba(color, 0));

  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.moveTo(start, -width);
  ctx.lineTo(start + length * 0.55, -width * 0.28);
  ctx.lineTo(start + length, 0);
  ctx.lineTo(start + length * 0.55, width * 0.28);
  ctx.lineTo(start, width);
  ctx.closePath();
  ctx.fill();
}

function drawCrystalBranch(ctx, start, angle, length, width, alpha, tint) {
  ctx.save();
  ctx.translate(start, 0);
  ctx.rotate(angle);
  drawCrystalRay(ctx, { length, width, alpha }, tint);
  ctx.restore();
}

function paintCrystalHalo(ctx, tint, radius) {
  const color = COLORS[tint];
  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
  halo.addColorStop(0, rgba(color, 0.34));
  halo.addColorStop(0.3, rgba(color, 0.17));
  halo.addColorStop(0.68, rgba(color, 0.045));
  halo.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, TAU);
  ctx.fill();
}

function paintCrystalCore(ctx, tint) {
  const color = COLORS[tint];
  const core = ctx.createRadialGradient(0, 0, 0, 0, 0, 26);
  core.addColorStop(0, rgba(COLORS.white, 0.98));
  core.addColorStop(0.26, rgba(color, 0.6));
  core.addColorStop(1, rgba(color, 0));

  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(0, 0, 26, 0, TAU);
  ctx.fill();

  ctx.fillStyle = rgba(COLORS.white, 0.97);
  ctx.beginPath();
  ctx.arc(0, 0, 4.6, 0, TAU);
  ctx.fill();
}

function paintSixFold(ctx, tint) {
  for (let i = 0; i < 6; i += 1) {
    ctx.save();
    ctx.rotate((i * TAU) / 6);
    drawCrystalRay(ctx, { length: 88, width: 4.2 }, tint);
    drawCrystalBranch(ctx, 38, 1.04, 21, 2.1, 0.84, tint);
    drawCrystalBranch(ctx, 38, -1.04, 21, 2.1, 0.84, tint);
    drawCrystalBranch(ctx, 57, 1.04, 14, 1.6, 0.68, tint);
    drawCrystalBranch(ctx, 57, -1.04, 14, 1.6, 0.68, tint);
    ctx.restore();
  }

  ctx.strokeStyle = rgba(tint === 'lavender' ? COLORS.lavender : COLORS.ice, 0.34);
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  for (let i = 0; i < 6; i += 1) {
    const angle = (i * TAU) / 6;
    const x = Math.cos(angle) * 23;
    const y = Math.sin(angle) * 23;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.stroke();
}

function paintFourFold(ctx, tint) {
  for (let i = 0; i < 4; i += 1) {
    ctx.save();
    ctx.rotate(Math.PI / 4 + (i * TAU) / 4);
    drawCrystalRay(ctx, { length: 88, width: 4.4 }, tint);
    drawCrystalBranch(ctx, 44, 1.02, 17, 1.9, 0.78, tint);
    drawCrystalBranch(ctx, 44, -1.02, 17, 1.9, 0.78, tint);
    ctx.restore();
  }

  for (let i = 0; i < 4; i += 1) {
    ctx.save();
    ctx.rotate((i * TAU) / 4);
    drawCrystalRay(ctx, { length: 42, width: 2.7, alpha: 0.84 }, tint);
    ctx.restore();
  }

  ctx.strokeStyle = rgba(COLORS.ice, 0.32);
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  for (let i = 0; i < 4; i += 1) {
    const angle = Math.PI / 4 + (i * TAU) / 4;
    const x = Math.cos(angle) * 22;
    const y = Math.sin(angle) * 22;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.stroke();
}

function paintEightFold(ctx, tint) {
  for (let i = 0; i < 8; i += 1) {
    ctx.save();
    ctx.rotate((i * TAU) / 8);
    if (i % 2 === 0) {
      drawCrystalRay(ctx, { length: 88, width: 3.8 }, tint);
    } else {
      drawCrystalRay(ctx, { length: 46, width: 2.5, alpha: 0.85 }, tint);
    }
    ctx.restore();
  }

  ctx.strokeStyle = rgba(COLORS.ice, 0.28);
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  for (let i = 0; i < 8; i += 1) {
    const angle = (i * TAU) / 8;
    const x = Math.cos(angle) * 19;
    const y = Math.sin(angle) * 19;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.stroke();
}

export function crystalSprite(variant, tint, filter = '') {
  return getVariantSprite(`crystal:${variant}:${tint}`, () => {
    const size = 192;
    const canvas = surface(size);
    const ctx = canvas.getContext('2d');

    ctx.translate(size / 2, size / 2);
    paintCrystalHalo(ctx, tint, 78);

    ctx.globalCompositeOperation = 'lighter';
    if (variant === 0) paintSixFold(ctx, tint);
    else if (variant === 1) paintFourFold(ctx, tint);
    else paintEightFold(ctx, tint);

    paintCrystalCore(ctx, tint);
    return canvas;
  }, filter);
}
