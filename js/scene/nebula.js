import { clamp } from '../core/random.js?v=9';
import { rgba } from './palette.js?v=10';
import {
  bakeCanvasFilterInto,
  getBakeFilters,
  isSceneBakeEnabled,
} from './sprite-bake.js?v=3';

const TAU = Math.PI * 2;
const OVERSCAN = 1.14;
const SHEET_SCALE = 0.42;

/*
 * Three soft haze sheets, painted once at low resolution and blended back in
 * with `screen`. Each sheet drifts along its own slow path, answers the cursor
 * at a different parallax strength, and breathes in brightness independently.
 * Blobs are placed around the reserved centre stage so the flower stays clear.
 */
const SHEETS = Object.freeze([
  {
    key: 'azure',
    alpha: 0.44,
    pulseMin: 0.62,
    pulseSpeed: 0.17,
    pulsePhase: 0.6,
    ampX: 17,
    ampY: 12,
    speedX: 0.052,
    speedY: 0.043,
    phase: 0.4,
    parallax: 8,
    breath: 0.02,
    breathSpeed: 0.06,
    blobs: [
      { x: 0.12, y: 0.16, rx: 0.27, ry: 0.2, rot: -0.3, color: [64, 118, 238], stops: [[0, 0.52], [0.38, 0.25], [0.74, 0.065], [1, 0]] },
      { x: 0.04, y: 0.52, rx: 0.19, ry: 0.3, rot: -0.14, color: [44, 88, 212], stops: [[0, 0.42], [0.42, 0.19], [0.78, 0.045], [1, 0]] },
      { x: 0.26, y: 0.9, rx: 0.3, ry: 0.2, rot: 0.1, color: [58, 110, 228], stops: [[0, 0.36], [0.45, 0.15], [0.8, 0.035], [1, 0]] },
    ],
  },
  {
    key: 'violet',
    alpha: 0.46,
    pulseMin: 0.6,
    pulseSpeed: 0.135,
    pulsePhase: 2.4,
    ampX: 19,
    ampY: 13,
    speedX: -0.047,
    speedY: 0.051,
    phase: 2.2,
    parallax: 14,
    breath: 0.024,
    breathSpeed: 0.052,
    blobs: [
      { x: 0.86, y: 0.17, rx: 0.25, ry: 0.21, rot: 0.44, color: [136, 96, 236], stops: [[0, 0.52], [0.4, 0.24], [0.76, 0.06], [1, 0]] },
      { x: 0.97, y: 0.56, rx: 0.19, ry: 0.3, rot: 0.16, color: [108, 80, 224], stops: [[0, 0.42], [0.44, 0.18], [0.78, 0.045], [1, 0]] },
      { x: 0.76, y: 0.9, rx: 0.28, ry: 0.18, rot: -0.2, color: [122, 88, 232], stops: [[0, 0.34], [0.45, 0.14], [0.8, 0.032], [1, 0]] },
      { x: 0.68, y: 0.06, rx: 0.2, ry: 0.09, rot: 0.1, color: [152, 114, 246], stops: [[0, 0.26], [0.45, 0.11], [0.8, 0.025], [1, 0]] },
    ],
  },
  {
    key: 'wisp',
    alpha: 0.5,
    pulseMin: 0.64,
    pulseSpeed: 0.21,
    pulsePhase: 4.1,
    ampX: 26,
    ampY: 17,
    speedX: 0.071,
    speedY: -0.058,
    phase: 4.4,
    parallax: 21,
    breath: 0.03,
    breathSpeed: 0.047,
    blobs: [
      { x: 0.21, y: 0.25, rx: 0.11, ry: 0.07, rot: -0.35, color: [96, 158, 255], stops: [[0, 0.5], [0.42, 0.22], [0.78, 0.05], [1, 0]] },
      { x: 0.09, y: 0.42, rx: 0.09, ry: 0.12, rot: -0.2, color: [72, 126, 246], stops: [[0, 0.46], [0.42, 0.2], [0.78, 0.045], [1, 0]] },
      { x: 0.3, y: 0.085, rx: 0.12, ry: 0.05, rot: 0.18, color: [126, 178, 255], stops: [[0, 0.44], [0.45, 0.18], [0.8, 0.04], [1, 0]] },
      { x: 0.7, y: 0.1, rx: 0.1, ry: 0.055, rot: 0.2, color: [158, 134, 255], stops: [[0, 0.44], [0.45, 0.18], [0.8, 0.04], [1, 0]] },
      { x: 0.91, y: 0.34, rx: 0.085, ry: 0.11, rot: 0.42, color: [150, 114, 250], stops: [[0, 0.46], [0.42, 0.2], [0.78, 0.045], [1, 0]] },
      { x: 0.86, y: 0.72, rx: 0.1, ry: 0.07, rot: -0.25, color: [126, 98, 238], stops: [[0, 0.42], [0.45, 0.17], [0.8, 0.038], [1, 0]] },
      { x: 0.14, y: 0.8, rx: 0.12, ry: 0.075, rot: 0.12, color: [88, 138, 246], stops: [[0, 0.44], [0.45, 0.18], [0.8, 0.04], [1, 0]] },
      { x: 0.6, y: 0.93, rx: 0.09, ry: 0.05, rot: -0.08, color: [116, 110, 242], stops: [[0, 0.36], [0.45, 0.14], [0.8, 0.03], [1, 0]] },
    ],
  },
]);

function paintSheet(width, height, blobs) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.round(width * SHEET_SCALE));
  canvas.height = Math.max(2, Math.round(height * SHEET_SCALE));
  const ctx = canvas.getContext('2d');
  /* Work in 0..1 space so blob coordinates are resolution independent. */
  ctx.setTransform(canvas.width, 0, 0, canvas.height, 0, 0);
  ctx.globalCompositeOperation = 'screen';

  for (const blob of blobs) {
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (const [offset, alpha] of blob.stops) {
      gradient.addColorStop(offset, rgba(blob.color, alpha));
    }

    ctx.save();
    ctx.translate(blob.x, blob.y);
    ctx.rotate(blob.rot);
    ctx.scale(blob.rx, blob.ry);
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  return canvas;
}

/** Slow-moving blue and violet nebula haze with gentle brightness breathing. */
export function createNebula() {
  let width = 0;
  let height = 0;
  let unit = 1;
  let sheets = [];

  /* M12-A: pre-filtered sheet variants; rebaked only when the preset grade
     or the resize generation changes, never per frame. */
  let bakedSheets = [];
  let bakedTargets = [];
  let bakedFilter = null;
  let bakedSource = null;

  function ensureBaked() {
    const filter = getBakeFilters().environment;
    if (filter === bakedFilter && bakedSource === sheets) return;
    bakedFilter = filter;
    bakedSource = sheets;
    if (!filter) {
      bakedSheets = sheets.map((sheet) => sheet.canvas);
      return;
    }
    for (let i = 0; i < sheets.length; i += 1) {
      bakedTargets[i] = bakeCanvasFilterInto(bakedTargets[i], sheets[i].canvas, filter);
    }
    bakedSheets = bakedTargets.slice(0, sheets.length);
  }

  function resize(nextWidth, nextHeight) {
    width = nextWidth;
    height = nextHeight;
    unit = clamp(Math.min(width, height) / 900, 0.55, 1.25);
    sheets = SHEETS.map((spec) => ({
      ...spec,
      canvas: paintSheet(width, height, spec.blobs),
    }));
  }

  function draw(ctx, time, pointerX, pointerY, alpha = 1) {
    if (!sheets.length || alpha <= 0.001) return;

    const baking = isSceneBakeEnabled();
    if (baking) ensureBaked();

    ctx.save();
    if (baking) ctx.filter = 'none';
    ctx.globalCompositeOperation = 'screen';
    ctx.imageSmoothingEnabled = true;

    for (let sheetIndex = 0; sheetIndex < sheets.length; sheetIndex += 1) {
      const sheet = sheets[sheetIndex];
      const driftX =
        Math.sin(time * sheet.speedX + sheet.phase) * sheet.ampX * unit +
        Math.sin(time * sheet.speedX * 0.47 + sheet.phase * 1.9) * sheet.ampX * 0.4 * unit +
        pointerX * sheet.parallax * unit;
      const driftY =
        Math.cos(time * sheet.speedY + sheet.phase * 1.3) * sheet.ampY * unit +
        Math.cos(time * sheet.speedY * 0.53 + sheet.phase * 0.7) * sheet.ampY * 0.35 * unit +
        pointerY * sheet.parallax * 0.72 * unit;

      const scale = 1 + sheet.breath * Math.sin(time * sheet.breathSpeed + sheet.phase * 0.8);
      const drawW = width * OVERSCAN * scale;
      const drawH = height * OVERSCAN * scale;
      const maxX = Math.max(0, (drawW - width) / 2 - 1);
      const maxY = Math.max(0, (drawH - height) / 2 - 1);
      const x = (width - drawW) / 2 + clamp(driftX, -maxX, maxX);
      const y = (height - drawH) / 2 + clamp(driftY, -maxY, maxY);

      const breathe = 0.5 + 0.5 * Math.sin(time * sheet.pulseSpeed + sheet.pulsePhase);
      ctx.globalAlpha = sheet.alpha * (sheet.pulseMin + (1 - sheet.pulseMin) * breathe) * clamp(alpha, 0, 1);
      ctx.drawImage(baking ? bakedSheets[sheetIndex] : sheet.canvas, x, y, drawW, drawH);
    }

    ctx.restore();
  }

  return { resize, draw };
}
