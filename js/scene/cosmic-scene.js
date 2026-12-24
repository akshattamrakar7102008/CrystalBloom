import { clamp } from '../core/random.js';
import { createBackdrop } from './backdrop.js';
import { createFlower } from './flower.js';
import { qualityFor } from './field.js';
import { createMeteorLayer } from './meteors.js';
import { createNebula } from './nebula.js';
import { createNetworkLayer } from './network.js';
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
  const nebula = createNebula();
  const particles = createParticleLayer();
  const network = createNetworkLayer();
  const meteors = createMeteorLayer();
  const flower = createFlower();

  /* Foreground pointer (mouse / touch): parallax, flower tilt, local particle response. */
  const pointer = { x: 0, y: 0, targetX: 0, targetY: 0, active: false, presence: 0 };
  /* Device tilt (mobile): steering for the sky only, when supported and permitted. */
  const tilt = { x: 0, y: 0, targetX: 0, targetY: 0, active: false };
  /* Resolved background steering: user input plus a slow autonomous drift. */
  const drift = { x: 0, y: 0 };
  const cursor = { x: 0, y: 0, power: 0, reach: 0, pull: 0 };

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
    nebula.resize(width, height);
    particles.resize(width, height, quality);
    meteors.resize(width, height);
    flower.resize(width, height, dpr, quality);
    network.resize(width, height, quality, dpr);

    return true;
  }

  function setPointer(x, y, active = true) {
    pointer.targetX = clamp(x, -1, 1);
    pointer.targetY = clamp(y, -1, 1);
    pointer.active = active !== false;
  }

  function setOrientation(x, y) {
    tilt.targetX = clamp(x, -1, 1);
    tilt.targetY = clamp(y, -1, 1);
    tilt.active = true;
  }

  function render(time, dt = 0, reduceMotion = false) {
    if (!quality) return;

    if (reduceMotion) {
      pointer.x = 0;
      pointer.y = 0;
      pointer.targetX = 0;
      pointer.targetY = 0;
      pointer.active = false;
      pointer.presence = 0;
      tilt.x = 0;
      tilt.y = 0;
      tilt.targetX = 0;
      tilt.targetY = 0;
      tilt.active = false;
      drift.x = 0;
      drift.y = 0;
      cursor.x = 0;
      cursor.y = 0;
      cursor.power = 0;
    } else {
      const step = Math.max(0, dt);
      const ease = 1 - Math.exp(-step * 4.2);
      pointer.x += (pointer.targetX - pointer.x) * ease;
      pointer.y += (pointer.targetY - pointer.y) * ease;
      pointer.presence +=
        ((pointer.active ? 1 : 0) - pointer.presence) * (1 - Math.exp(-step * 5.2));

      const easeTilt = 1 - Math.exp(-step * 2.8);
      tilt.x += (tilt.targetX - tilt.x) * easeTilt;
      tilt.y += (tilt.targetY - tilt.y) * easeTilt;

      /* Slow Lissajous drift keeps the sky breathing when nobody is steering. */
      const autoX = Math.sin(time * 0.083) * 0.3 + Math.sin(time * 0.029 + 1.4) * 0.1;
      const autoY = Math.cos(time * 0.067 + 0.6) * 0.24 + Math.cos(time * 0.023 + 2.1) * 0.08;
      const steerX = pointer.active ? pointer.x : tilt.active ? tilt.x * 0.9 : 0;
      const steerY = pointer.active ? pointer.y : tilt.active ? tilt.y * 0.9 : 0;
      const autoWeight = pointer.active || tilt.active ? 0.7 : 1;
      drift.x = steerX + autoX * autoWeight;
      drift.y = steerY + autoY * autoWeight;

      const sizeScale = quality.scale;
      cursor.x = (pointer.x * 0.5 + 0.5) * width;
      cursor.y = (pointer.y * 0.5 + 0.5) * height;
      cursor.power = pointer.presence;
      cursor.reach = 175 * sizeScale;
      cursor.pull = 22 * sizeScale;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    backdrop.draw(ctx, time, drift.x, drift.y);
    nebula.draw(ctx, time, drift.x, drift.y);
    particles.draw(ctx, time, drift.x, drift.y, cursor);
    network.draw(ctx, time, pointer.x, pointer.y, cursor, reduceMotion);
    if (!reduceMotion) meteors.draw(ctx, width, height, time);
    flower.draw(ctx, time, pointer.x, pointer.y);
  }

  return { resize, render, setPointer, setOrientation };
}
