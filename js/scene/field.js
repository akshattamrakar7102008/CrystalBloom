import { clamp, gaussian } from '../core/random.js?v=9';

/**
 * Normalised composition shared by the baked backdrop and living particles.
 * The star clouds gather across the top and fall down the edges, leaving a
 * calmer luminous stage in the lower centre for the crystal flower.
 */
export const STAGE = Object.freeze({
  x: 0.5,
  y: 0.655,
  rx: 0.25,
  ry: 0.2,
});

export const CLOUDS = Object.freeze([
  { x: 0.1, y: 0.1, rx: 0.29, ry: 0.23, rot: -0.3, weight: 0.15, mood: 'cool' },
  { x: 0.43, y: 0.16, rx: 0.35, ry: 0.16, rot: 0.16, weight: 0.22, mood: 'blue' },
  { x: 0.81, y: 0.17, rx: 0.27, ry: 0.21, rot: 0.48, weight: 0.17, mood: 'violet' },
  { x: 0.98, y: 0.44, rx: 0.15, ry: 0.27, rot: 0.18, weight: 0.065, mood: 'blue' },
  { x: 0.03, y: 0.45, rx: 0.15, ry: 0.27, rot: -0.16, weight: 0.07, mood: 'cool' },
  { x: 0.65, y: 0.11, rx: 0.105, ry: 0.075, rot: 0.28, weight: 0.065, mood: 'warm' },
  { x: 0.49, y: 0.7, rx: 0.29, ry: 0.14, rot: 0.04, weight: 0.06, mood: 'cool' },
]);

const MOOD_TINTS = Object.freeze({
  cool: [
    ['ice', 0.45],
    ['white', 0.27],
    ['blue', 0.28],
  ],
  blue: [
    ['blue', 0.38],
    ['ice', 0.38],
    ['white', 0.2],
    ['lavender', 0.04],
  ],
  violet: [
    ['lavender', 0.3],
    ['blue', 0.24],
    ['ice', 0.31],
    ['white', 0.15],
  ],
  warm: [
    ['amber', 0.42],
    ['warm', 0.35],
    ['ice', 0.17],
    ['white', 0.06],
  ],
  ambient: [
    ['ice', 0.36],
    ['blue', 0.22],
    ['white', 0.24],
    ['lavender', 0.1],
    ['amber', 0.08],
  ],
});

const CLOUD_WEIGHT_TOTAL = CLOUDS.reduce((total, cloud) => total + cloud.weight, 0);

function pickWeighted(rng, entries) {
  let roll = rng();
  for (const [value, weight] of entries) {
    roll -= weight;
    if (roll <= 0) return value;
  }
  return entries[entries.length - 1][0];
}

function pickCloud(rng) {
  let roll = rng() * CLOUD_WEIGHT_TOTAL;
  for (const cloud of CLOUDS) {
    roll -= cloud.weight;
    if (roll <= 0) return cloud;
  }
  return CLOUDS[CLOUDS.length - 1];
}

export function pickTint(rng, mood) {
  return pickWeighted(rng, MOOD_TINTS[mood] ?? MOOD_TINTS.ambient);
}

function stageMask(x, y) {
  const dx = (x - STAGE.x) / STAGE.rx;
  const dy = (y - STAGE.y) / STAGE.ry;
  return Math.exp(-0.5 * (dx * dx + dy * dy));
}

/**
 * Samples one point from the star-cloud composition.
 * `ambientWeight` loosens the clouds into sparse background stars, while
 * `stageStrength` keeps the future flower stage quiet and readable.
 */
export function samplePoint(rng, { ambientWeight = 0.15, stageStrength = 0.9 } = {}) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    let x;
    let y;
    let mood = 'ambient';

    if (rng() < ambientWeight) {
      x = rng();
      y = rng();
    } else {
      const cloud = pickCloud(rng);
      mood = cloud.mood;

      const gx = gaussian(rng);
      const gy = gaussian(rng);
      const cos = Math.cos(cloud.rot);
      const sin = Math.sin(cloud.rot);
      const spread = 0.5;

      x = cloud.x + (gx * cos * cloud.rx - gy * sin * cloud.ry) * spread;
      y = cloud.y + (gx * sin * cloud.rx + gy * cos * cloud.ry) * spread;
    }

    if (x < -0.04 || x > 1.04 || y < -0.04 || y > 1.04) continue;

    const rejection = stageStrength * stageMask(x, y);
    if (attempt < 6 && rng() < rejection) continue;

    return {
      x,
      y,
      tintKey: pickTint(rng, mood),
    };
  }

  // Extremely unlikely fallback, still safely outside the central stage.
  return {
    x: rng() * 0.16 + 0.42,
    y: rng() * 0.12 + 0.03,
    tintKey: pickTint(rng, 'ambient'),
  };
}

const QUALITY_PRESETS = Object.freeze({
  /* Auto is the original Milestone 9 budget, unchanged. */
  auto: Object.freeze({ pixelBudget: 9_000_000, minDpr: 1, density: 1 }),
  high: Object.freeze({ pixelBudget: 16_000_000, minDpr: 1, density: 1 }),
  medium: Object.freeze({ pixelBudget: 5_000_000, minDpr: 0.75, density: 0.75 }),
  low: Object.freeze({ pixelBudget: 2_500_000, minDpr: 0.5, density: 0.5 }),
});

export const QUALITY_MODES = Object.freeze(Object.keys(QUALITY_PRESETS));

export function normalizeQualityMode(mode) {
  return typeof mode === 'string' && Object.hasOwn(QUALITY_PRESETS, mode)
    ? mode
    : 'auto';
}

/** Drawing-buffer DPR for a viewport and quality mode. */
export function resolveQualityDpr(width, height, deviceDpr = 1, mode = 'auto') {
  const preset = QUALITY_PRESETS[normalizeQualityMode(mode)];
  const cap = Math.min(Number.isFinite(deviceDpr) && deviceDpr > 0 ? deviceDpr : 1, 2);
  const budgetDpr = Math.sqrt(preset.pixelBudget / Math.max(1, width * height));
  return Math.max(preset.minDpr, Math.min(cap, budgetDpr));
}

/** Density and visual scale budgets for the current viewport. */
export function qualityFor(width, height, mode = 'auto') {
  const preset = QUALITY_PRESETS[normalizeQualityMode(mode)];
  const area = width * height;
  const areaFactor = clamp(Math.sqrt(area / (1440 * 900)), 0.5, 1.25);
  const smallestSide = Math.min(width, height);
  const density = preset.density;

  return Object.freeze({
    areaFactor,
    scale: clamp(smallestSide / 900, 0.68, 1.08),
    staticDust: Math.round(13500 * areaFactor * density),
    dust: Math.round(920 * areaFactor * density),
    stars: Math.round(128 * areaFactor * density),
    crystals: Math.round(22 * areaFactor * density),
    bokeh: Math.round(24 * Math.sqrt(areaFactor) * density),
  });
}
