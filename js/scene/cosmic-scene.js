import { clamp } from '../core/random.js';
import { createBackdrop } from './backdrop.js';
import { createFlower } from './flower.js';
import { qualityFor } from './field.js';
import { createMeteorLayer } from './meteors.js';
import { createParticleLayer } from './particles.js';

const PIXEL_BUDGET = 9_000_000;

function resolveDpr(width, height) {
  const deviceDpr = Math.min(window.devicePixelRatio || 1, 2);
  const budgetDpr = Math.sqrt(PIXEL_BUDGET / Math.max(1, width * height));
  return Math.max(1, Math.min(deviceDpr, budgetDpr));
}

export function createCosmicScene(canvas) {
  const stage = canvas.parentElement ?? canvas;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return null;

  const backdrop = createBackdrop();
  const particles = createParticleLayer();
  const meteors = createMeteorLayer();
  const flower = createFlower();

  const pointer = { x: 0, y: 0, targetX: 0, targetY: 0 };
  let width = 0;
  let height = 0;
  let dpr = 0;
  let quality = null;

  function measure() {
    const rect = stage.getBoundingClientRect();
    return {
      width: Math.max(1, Math.round(rect.width)),
      height: Math.max(1, Math.round(rect.height)),
    };
  }

  /** Re-measures and rebuilds only when viewport size or pixel ratio changed. */
  function resize() {
    const size = measure();
    const nextDpr = resolveDpr(size.width, size.height);

    if (
      size.width === width &&
      size.height === height &&
      Math.abs(nextDpr - dpr) < 0.001
    ) {
      return false;
    }

    width = size.width;
    height = size.height;
    dpr = nextDpr;

    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;

    quality = qualityFor(width, height);
    backdrop.resize(width, height, dpr, quality);
    particles.resize(width, height, quality);
    meteors.resize(width, height);
    flower.resize(width, height, dpr, quality);

    return true;
  }

  function setPointer(x, y) {
    pointer.targetX = clamp(x, -1, 1);
    pointer.targetY = clamp(y, -1, 1);
  }

  function render(time, dt = 0, reduceMotion = false) {
    if (!quality) return;

    if (reduceMotion) {
      pointer.x = 0;
      pointer.y = 0;
      pointer.targetX = 0;
      pointer.targetY = 0;
    } else {
      const ease = 1 - Math.exp(-Math.max(0, dt) * 4.2);
      pointer.x += (pointer.targetX - pointer.x) * ease;
      pointer.y += (pointer.targetY - pointer.y) * ease;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    backdrop.draw(ctx, time, pointer.x, pointer.y);
    particles.draw(ctx, time, pointer.x, pointer.y);
    if (!reduceMotion) meteors.draw(ctx, width, height, time);
    flower.draw(ctx, time, pointer.x, pointer.y);
  }

  return { resize, render, setPointer };
}
