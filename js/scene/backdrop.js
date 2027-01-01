import { clamp, createRng, gaussian } from '../core/random.js?v=9';
import { CLOUDS, samplePoint } from './field.js?v=10';
import { COLORS, rgba } from './palette.js?v=10';
import {
  bakeCanvasFilterInto,
  getBakeFilters,
  isSceneBakeEnabled,
} from './sprite-bake.js?v=3';

const TAU = Math.PI * 2;
const BACKDROP_SEED = 0x0c0ff33;

function softEllipse(ctx, width, height, ellipse) {
  const { x, y, rx, ry, rot = 0, color, stops } = ellipse;
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  for (const [offset, alpha] of stops) {
    gradient.addColorStop(offset, rgba(color, alpha));
  }

  ctx.save();
  ctx.translate(x * width, y * height);
  ctx.rotate(rot);
  ctx.scale(rx * width, ry * height);
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function paintNebula(ctx, width, height) {
  const glows = [
    // Broad indigo atmosphere and the luminous band across the top.
    { x: 0.08, y: 0.1, rx: 0.44, ry: 0.35, rot: -0.34, color: [44, 78, 172], stops: [[0, 0.24], [0.36, 0.11], [0.72, 0.026], [1, 0]] },
    { x: 0.13, y: 0.1, rx: 0.22, ry: 0.16, rot: -0.3, color: COLORS.ice, stops: [[0, 0.07], [0.45, 0.03], [1, 0]] },
    { x: 0.45, y: 0.14, rx: 0.42, ry: 0.17, rot: 0.12, color: [60, 104, 212], stops: [[0, 0.2], [0.4, 0.08], [0.76, 0.02], [1, 0]] },
    { x: 0.52, y: 0.12, rx: 0.2, ry: 0.075, rot: 0.15, color: COLORS.ice, stops: [[0, 0.05], [0.45, 0.02], [1, 0]] },
    { x: 0.83, y: 0.17, rx: 0.32, ry: 0.25, rot: 0.46, color: [112, 86, 206], stops: [[0, 0.19], [0.4, 0.08], [0.76, 0.022], [1, 0]] },

    // Restrained warm embers inside the upper-right cloud.
    { x: 0.65, y: 0.105, rx: 0.135, ry: 0.09, rot: 0.25, color: [244, 162, 104], stops: [[0, 0.2], [0.4, 0.09], [0.76, 0.025], [1, 0]] },
    { x: 0.74, y: 0.08, rx: 0.08, ry: 0.06, rot: 0.1, color: COLORS.warm, stops: [[0, 0.14], [0.5, 0.05], [1, 0]] },

    // Wisps sinking along both edges of the frame.
    { x: 0.01, y: 0.45, rx: 0.2, ry: 0.29, rot: -0.16, color: [38, 72, 178], stops: [[0, 0.12], [0.48, 0.05], [0.8, 0.014], [1, 0]] },
    { x: 0.99, y: 0.55, rx: 0.18, ry: 0.3, rot: 0.18, color: [56, 72, 196], stops: [[0, 0.11], [0.48, 0.042], [0.8, 0.012], [1, 0]] },

    // Quiet, breathable stage reserved for the bloom.
    { x: 0.5, y: 0.655, rx: 0.34, ry: 0.19, rot: 0, color: [46, 84, 166], stops: [[0, 0.095], [0.45, 0.042], [0.76, 0.011], [1, 0]] },
    { x: 0.5, y: 0.645, rx: 0.13, ry: 0.085, rot: 0, color: [118, 168, 236], stops: [[0, 0.042], [0.5, 0.014], [1, 0]] },

    // Faint depth at the very bottom keeps the composition grounded.
    { x: 0.5, y: 1.02, rx: 0.72, ry: 0.22, rot: 0, color: [20, 42, 92], stops: [[0, 0.25], [0.55, 0.1], [1, 0]] },
    { x: 0.88, y: 0.86, rx: 0.3, ry: 0.21, rot: -0.2, color: [50, 58, 168], stops: [[0, 0.065], [0.55, 0.022], [1, 0]] },
  ];

  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (const glow of glows) softEllipse(ctx, width, height, glow);
  ctx.restore();
}

function paintCloudTexture(ctx, width, height) {
  const rng = createRng(BACKDROP_SEED ^ 0x51f15e);
  const palettes = {
    cool: [COLORS.blue, COLORS.ice],
    blue: [COLORS.deepBlue, COLORS.blue, COLORS.ice],
    violet: [COLORS.lavender, COLORS.deepBlue],
    warm: [COLORS.amber, COLORS.warm],
  };

  ctx.save();
  ctx.globalCompositeOperation = 'screen';

  for (const cloud of CLOUDS) {
    const palette = palettes[cloud.mood];
    const count = cloud.mood === 'warm' ? 3 : 5;

    for (let i = 0; i < count; i += 1) {
      const ox = gaussian(rng) * cloud.rx * 0.28;
      const oy = gaussian(rng) * cloud.ry * 0.26;
      const rx = cloud.rx * (0.11 + rng() * 0.17);
      const ry = cloud.ry * (0.15 + rng() * 0.2);
      const color = palette[Math.floor(rng() * palette.length)];
      const strength = cloud.mood === 'warm' ? 0.05 + rng() * 0.04 : 0.034 + rng() * 0.042;

      softEllipse(ctx, width, height, {
        x: cloud.x + ox,
        y: cloud.y + oy,
        rx,
        ry,
        rot: cloud.rot + (rng() - 0.5) * 0.5,
        color,
        stops: [[0, strength], [0.4, strength * 0.46], [0.76, strength * 0.13], [1, 0]],
      });
    }
  }

  ctx.restore();
}

function paintDust(ctx, width, height, quality) {
  const rng = createRng(BACKDROP_SEED ^ 0xd057);
  const dust = quality.staticDust;

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  for (let i = 0; i < dust; i += 1) {
    const point = samplePoint(rng, { ambientWeight: 0.1, stageStrength: 0.95 });
    const x = point.x * width;
    const y = point.y * height;
    if (x < -3 || x > width + 3 || y < -3 || y > height + 3) continue;

    const roll = rng();
    const bright = roll > 0.87;
    const size = bright
      ? 0.85 + Math.pow(rng(), 1.7) * 1.15
      : 0.38 + Math.pow(rng(), 2) * 1.0;
    const alpha = Math.min(
      1,
      0.22 + Math.pow(roll, 1.04) * 0.74 - (bright ? 0.02 : 0),
    );
    const color = COLORS[bright ? (rng() < 0.62 ? 'white' : 'ice') : point.tintKey];

    if (bright) {
      ctx.fillStyle = rgba(color, alpha * 0.05);
      ctx.beginPath();
      ctx.arc(x, y, size * 1.75, 0, TAU);
      ctx.fill();
    }

    ctx.fillStyle = rgba(color, alpha);
    ctx.beginPath();
    ctx.arc(x, y, size * 0.5, 0, TAU);
    ctx.fill();
  }

  ctx.restore();
}

/**
 * Bakes the celestial environment into two overscan sheets:
 *   1. the opaque far nebula / cloud texture,
 *   2. a transparent sheet of fine star dust.
 * Keeping them separate lets each drift at its own parallax speed.
 */
export function createBackdrop() {
  let farLayer = null;
  let starLayer = null;
  let width = 0;
  let height = 0;

  /* M12-A: the two static sheets are pre-filtered once per preset change so
     the animation loop blits them without a per-operation canvas filter.
     Colour filters never touch alpha, so the baked blit is pixel-identical. */
  let farBaked = null;
  let starBaked = null;
  let farBakedTarget = null;
  let starBakedTarget = null;
  let bakedFilter = null;
  let bakedSource = null;

  function ensureBaked() {
    const filter = getBakeFilters().environment;
    if (filter === bakedFilter && bakedSource === farLayer) return;
    bakedFilter = filter;
    bakedSource = farLayer;
    if (!filter) {
      farBaked = farLayer;
      starBaked = starLayer;
      return;
    }
    farBakedTarget = bakeCanvasFilterInto(farBakedTarget, farLayer, filter);
    starBakedTarget = bakeCanvasFilterInto(starBakedTarget, starLayer, filter);
    farBaked = farBakedTarget;
    starBaked = starBakedTarget;
  }

  function resize(nextWidth, nextHeight, dpr, quality) {
    width = nextWidth;
    height = nextHeight;

    farLayer = document.createElement('canvas');
    farLayer.width = Math.max(1, Math.round(width * dpr));
    farLayer.height = Math.max(1, Math.round(height * dpr));

    const far = farLayer.getContext('2d', { alpha: false });
    far.setTransform(dpr, 0, 0, dpr, 0, 0);

    const base = far.createLinearGradient(0, 0, width * 0.82, height);
    base.addColorStop(0, '#040814');
    base.addColorStop(0.36, '#050a18');
    base.addColorStop(0.7, '#030711');
    base.addColorStop(1, '#02040b');
    far.fillStyle = base;
    far.fillRect(0, 0, width, height);

    paintNebula(far, width, height);
    paintCloudTexture(far, width, height);

    starLayer = document.createElement('canvas');
    starLayer.width = farLayer.width;
    starLayer.height = farLayer.height;

    const stars = starLayer.getContext('2d');
    stars.setTransform(dpr, 0, 0, dpr, 0, 0);
    paintDust(stars, width, height, quality);
  }

  function blit(ctx, layer, overscan, driftX, driftY) {
    const drawWidth = width * overscan;
    const drawHeight = height * overscan;
    const marginX = (drawWidth - width) / 2;
    const marginY = (drawHeight - height) / 2;
    const maxDriftX = Math.max(0, marginX - 0.5);
    const maxDriftY = Math.max(0, marginY - 0.5);
    const dx = -marginX + clamp(driftX, -maxDriftX, maxDriftX);
    const dy = -marginY + clamp(driftY, -maxDriftY, maxDriftY);

    ctx.drawImage(layer, dx, dy, drawWidth, drawHeight);
  }

  function draw(ctx, time, pointerX, pointerY, alpha = 1) {
    if (!farLayer || !starLayer || alpha <= 0.001) return;

    const baking = isSceneBakeEnabled();
    if (baking) ensureBaked();

    ctx.save();
    /* Baked sheets already carry the preset grade; skip the per-op filter. */
    if (baking) ctx.filter = 'none';
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = true;

    /* Far nebula and baked clouds: slow breathing drift, barely answers the cursor. */
    blit(
      ctx,
      baking ? farBaked : farLayer,
      1.06,
      Math.sin(time * 0.045) * 4 + pointerX * 7,
      Math.cos(time * 0.037) * 3 + pointerY * 5,
    );

    /* Mid-distance baked star dust: noticeably stronger parallax than the nebula. */
    blit(
      ctx,
      baking ? starBaked : starLayer,
      1.06,
      Math.sin(time * 0.031 + 1.2) * 3.2 + pointerX * 15,
      Math.cos(time * 0.027 + 0.5) * 2.4 + pointerY * 11,
    );

    ctx.restore();
  }

  return { resize, draw };
}
