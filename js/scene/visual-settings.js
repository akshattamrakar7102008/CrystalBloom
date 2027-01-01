/*
 * M11-A - visual customization settings foundation.
 *
 * Pure, deterministic schema, presets, normalization and persistence. The
 * default ("crystal-paradise") values are the neutral M10 baseline: hue shifts
 * are 0 and every multiplier is 1, so applying defaults cannot change the
 * approved rendering until a later batch explicitly maps these fields.
 */

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function range(label, min, max, step, defaultValue) {
  return Object.freeze({ label, min, max, step, default: defaultValue });
}

/* Centralized schema: UI controls and normalization both derive from this. */
export const VISUAL_SETTINGS_SCHEMA = deepFreeze({
  environment: {
    label: 'Environment',
    fields: {
      hueShift: range('Atmosphere hue', -180, 180, 1, 0),
      saturation: range('Colour saturation', 0.5, 1.5, 0.01, 1),
      brightness: range('Sky brightness', 0.6, 1.4, 0.01, 1),
      atmosphereDensity: range('Atmosphere density', 0.25, 1.75, 0.01, 1),
    },
  },
  flower: {
    label: 'Flower & crystal',
    fields: {
      hueShift: range('Flower & crystal hue', -90, 90, 1, 0),
      crystalClarity: range('Crystal clarity', 0.5, 1.5, 0.01, 1),
      glow: range('Flower glow', 0.5, 1.5, 0.01, 1),
      coreWarmth: range('Core warmth', 0.5, 1.5, 0.01, 1),
    },
  },
  particles: {
    label: 'Particles',
    fields: {
      density: range('Particle density', 0.25, 1.5, 0.01, 1),
      size: range('Particle size', 0.5, 1.5, 0.01, 1),
      speed: range('Particle drift speed', 0.5, 1.5, 0.01, 1),
      sparkle: range('Sparkle strength', 0.5, 1.5, 0.01, 1),
    },
  },
  effects: {
    label: 'Advanced effects',
    fields: {
      bloom: range('Bloom intensity', 0, 1.5, 0.01, 1),
      shimmer: range('Shimmer', 0, 1.5, 0.01, 1),
      vignette: range('Vignette', 0, 1.5, 0.01, 1),
      grain: range('Film grain', 0, 1.5, 0.01, 1),
    },
  },
});

export const VISUAL_SETTING_GROUPS = Object.freeze(Object.keys(VISUAL_SETTINGS_SCHEMA));

export const VISUAL_STORAGE_KEY = 'crystalbloom.visualSettings.v1';
export const VISUAL_SAVED_STORAGE_KEY = 'crystalbloom.visualSettings.custom.v1';
export const VISUAL_DEFAULT_PRESET = 'crystal-paradise';
export const VISUAL_CUSTOM_PRESET = 'custom';
export const VISUAL_PRESET_IDS = Object.freeze([
  'cosmic-dream',
  'crystal-paradise',
  'frozen-aurora',
  'celestial-night',
]);

function buildDefaults() {
  const settings = { preset: VISUAL_DEFAULT_PRESET };
  for (const [groupKey, group] of Object.entries(VISUAL_SETTINGS_SCHEMA)) {
    settings[groupKey] = {};
    for (const [fieldKey, field] of Object.entries(group.fields)) {
      settings[groupKey][fieldKey] = field.default;
    }
  }
  return settings;
}

/* Neutral M10 baseline: zero hue shifts and unit multipliers. */
export const DEFAULT_VISUAL_SETTINGS = deepFreeze(buildDefaults());

const BASELINE_VALUES = (() => {
  const { preset: _preset, ...values } = buildDefaults();
  return values;
})();

export const VISUAL_PRESETS = deepFreeze({
  'cosmic-dream': {
    id: 'cosmic-dream',
    label: 'Cosmic Dream',
    description:
      'Violet-leaning skies, generous stardust and a soft, luminous flower glow.',
    values: {
      environment: { hueShift: -18, saturation: 1.15, brightness: 0.95, atmosphereDensity: 1.3 },
      flower: { hueShift: 10, crystalClarity: 0.95, glow: 1.2, coreWarmth: 1.1 },
      particles: { density: 1.25, size: 1.05, speed: 0.9, sparkle: 1.15 },
      effects: { bloom: 1.15, shimmer: 1.1, vignette: 1.05, grain: 0.8 },
    },
  },
  'crystal-paradise': {
    id: 'crystal-paradise',
    label: 'Crystal Paradise',
    description:
      'The calibrated M10 baseline: balanced icy crystal, neutral atmosphere and the original Grand Bloom.',
    values: BASELINE_VALUES,
  },
  'frozen-aurora': {
    id: 'frozen-aurora',
    label: 'Frozen Aurora',
    description:
      'Cool cyan light, crisp crystal facets and brighter aurora shimmer.',
    values: {
      environment: { hueShift: 28, saturation: 1.2, brightness: 1.08, atmosphereDensity: 1.4 },
      flower: { hueShift: 34, crystalClarity: 1.3, glow: 0.95, coreWarmth: 0.75 },
      particles: { density: 1.1, size: 0.95, speed: 0.85, sparkle: 1.35 },
      effects: { bloom: 0.95, shimmer: 1.3, vignette: 0.9, grain: 0.9 },
    },
  },
  'celestial-night': {
    id: 'celestial-night',
    label: 'Celestial Night',
    description:
      'Deep indigo skies, restrained glow and a quiet, star-focused atmosphere.',
    values: {
      environment: { hueShift: -35, saturation: 0.9, brightness: 0.85, atmosphereDensity: 0.7 },
      flower: { hueShift: -15, crystalClarity: 1.15, glow: 0.9, coreWarmth: 1.15 },
      particles: { density: 0.8, size: 0.9, speed: 0.75, sparkle: 1.25 },
      effects: { bloom: 0.85, shimmer: 0.8, vignette: 1.2, grain: 0.7 },
    },
  },
});

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function stepPrecision(step) {
  const text = String(step);
  if (text.includes('e-')) return Number(text.split('e-')[1]);
  const dot = text.indexOf('.');
  return dot === -1 ? 0 : text.length - dot - 1;
}

function normalizeVisualValue(value, field) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return field.default;
  const clamped = Math.min(field.max, Math.max(field.min, value));
  const precision = stepPrecision(field.step);
  const snapped = Number((Math.round(clamped / field.step) * field.step).toFixed(precision));
  return Math.min(field.max, Math.max(field.min, snapped));
}

export function normalizeVisualPreset(preset) {
  if (typeof preset !== 'string') return VISUAL_DEFAULT_PRESET;
  if (preset === VISUAL_CUSTOM_PRESET || Object.hasOwn(VISUAL_PRESETS, preset)) {
    return preset;
  }
  return VISUAL_DEFAULT_PRESET;
}

/**
 * Returns a complete, validated settings object. Missing or invalid fields
 * fall back to schema defaults (not to a preset's values); out-of-range
 * numbers are clamped and snapped to the schema step; unknown keys are dropped.
 */
export function normalizeVisualSettings(input) {
  const source = isPlainObject(input) ? input : {};
  const result = { preset: normalizeVisualPreset(source.preset) };
  for (const [groupKey, group] of Object.entries(VISUAL_SETTINGS_SCHEMA)) {
    const rawGroup = isPlainObject(source[groupKey]) ? source[groupKey] : {};
    const nextGroup = {};
    for (const [fieldKey, field] of Object.entries(group.fields)) {
      nextGroup[fieldKey] = normalizeVisualValue(rawGroup[fieldKey], field);
    }
    result[groupKey] = nextGroup;
  }
  return result;
}

export function createDefaultVisualSettings() {
  return normalizeVisualSettings(DEFAULT_VISUAL_SETTINGS);
}

export function createVisualSettings(overrides = {}) {
  return normalizeVisualSettings(overrides);
}

/** Builds a fresh settings object from a named preset; unknown ids fall back to default. */
export function applyVisualPreset(presetId) {
  const id =
    typeof presetId === 'string' && Object.hasOwn(VISUAL_PRESETS, presetId)
      ? presetId
      : VISUAL_DEFAULT_PRESET;
  const { values } = VISUAL_PRESETS[id];
  return normalizeVisualSettings({ preset: id, ...values });
}

/** Descriptor for a settings object or preset id; unknown/custom falls back to default. */
export function visualPresetFor(settingsOrId) {
  const id =
    typeof settingsOrId === 'string'
      ? settingsOrId
      : settingsOrId && typeof settingsOrId === 'object'
        ? settingsOrId.preset
        : null;
  return typeof id === 'string' && Object.hasOwn(VISUAL_PRESETS, id)
    ? VISUAL_PRESETS[id]
    : VISUAL_PRESETS[VISUAL_DEFAULT_PRESET];
}

function filterPart(name, value, unit = '') {
  return `${name}(${value}${unit})`;
}

/**
 * Derives the single render-facing parameter object consumed by the scene and
 * its layers. Default values produce empty filter strings and unit
 * multipliers, letting the scene skip every transform for the M10 baseline.
 */
export function deriveVisualRenderParams(settings) {
  const normalized = normalizeVisualSettings(settings);
  const env = normalized.environment;
  const flower = normalized.flower;
  const particles = normalized.particles;
  const effects = normalized.effects;

  const environmentColorNeutral =
    env.hueShift === 0 && env.saturation === 1 && env.brightness === 1;
  const flowerColorNeutral = flower.hueShift === 0 && flower.crystalClarity === 1;

  const environmentFilter = environmentColorNeutral
    ? ''
    : [
        env.hueShift !== 0 ? filterPart('hue-rotate', env.hueShift, 'deg') : '',
        env.saturation !== 1 ? filterPart('saturate', env.saturation) : '',
        env.brightness !== 1 ? filterPart('brightness', env.brightness) : '',
      ]
        .filter(Boolean)
        .join(' ');

  const flowerFilter = flowerColorNeutral
    ? ''
    : [
        flower.hueShift !== 0 ? filterPart('hue-rotate', flower.hueShift, 'deg') : '',
        flower.crystalClarity !== 1 ? filterPart('contrast', flower.crystalClarity) : '',
      ]
        .filter(Boolean)
        .join(' ');

  return deepFreeze({
    preset: normalized.preset,
    environment: {
      ...env,
      colorNeutral: environmentColorNeutral,
      filter: environmentFilter,
    },
    flower: {
      ...flower,
      colorNeutral: flowerColorNeutral,
      filter: flowerFilter,
    },
    particles: { ...particles },
    effects: { ...effects },
    neutral: {
      environment: environmentColorNeutral && env.atmosphereDensity === 1,
      environmentColor: environmentColorNeutral,
      atmosphere: env.atmosphereDensity === 1,
      flower:
        flower.hueShift === 0 &&
        flower.crystalClarity === 1 &&
        flower.glow === 1 &&
        flower.coreWarmth === 1,
      flowerColor: flowerColorNeutral,
      particles:
        particles.density === 1 &&
        particles.size === 1 &&
        particles.speed === 1 &&
        particles.sparkle === 1,
      effects:
        effects.bloom === 1 &&
        effects.shimmer === 1 &&
        effects.vignette === 1 &&
        effects.grain === 1,
    },
  });
}

export const DEFAULT_VISUAL_RENDER_PARAMS = deriveVisualRenderParams(DEFAULT_VISUAL_SETTINGS);

function resolveStorage(storage) {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadVisualSettings(storage) {
  const store = resolveStorage(storage);
  if (!store || typeof store.getItem !== 'function') {
    return createDefaultVisualSettings();
  }
  try {
    const raw = store.getItem(VISUAL_STORAGE_KEY);
    if (!raw) return createDefaultVisualSettings();
    return normalizeVisualSettings(JSON.parse(raw));
  } catch {
    return createDefaultVisualSettings();
  }
}

export function saveVisualSettings(storage, settings) {
  const store = resolveStorage(storage);
  const normalized = normalizeVisualSettings(settings);
  if (!store || typeof store.setItem !== 'function') return false;
  try {
    store.setItem(VISUAL_STORAGE_KEY, JSON.stringify(normalized));
    return true;
  } catch {
    return false;
  }
}

function normalizeSavedCustom(input) {
  return normalizeVisualSettings({ ...normalizeVisualSettings(input), preset: VISUAL_CUSTOM_PRESET });
}

/**
 * Reads the optional saved custom configuration slot. Returns null when no
 * valid saved configuration exists so the UI can reflect availability.
 * This slot is independent from the active settings key and audio reactivity.
 */
export function loadSavedVisualSettings(storage) {
  const store = resolveStorage(storage);
  if (!store || typeof store.getItem !== 'function') return null;
  try {
    const raw = store.getItem(VISUAL_SAVED_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!isPlainObject(parsed)) return null;
    return normalizeSavedCustom(parsed);
  } catch {
    return null;
  }
}

/** Stores a custom snapshot without changing the active settings key. */
export function saveCustomVisualSettings(storage, settings) {
  const store = resolveStorage(storage);
  const saved = normalizeSavedCustom(settings);
  if (!store || typeof store.setItem !== 'function') return false;
  try {
    store.setItem(VISUAL_SAVED_STORAGE_KEY, JSON.stringify(saved));
    return true;
  } catch {
    return false;
  }
}

/**
 * Restores defaults. Removes the saved visual key when possible, otherwise
 * overwrites it with defaults; storage failures never throw and defaults are
 * still returned for in-memory use.
 */
export function resetVisualSettings(storage) {
  const store = resolveStorage(storage);
  const defaults = createDefaultVisualSettings();
  if (!store) return defaults;
  try {
    if (typeof store.removeItem === 'function') {
      store.removeItem(VISUAL_STORAGE_KEY);
      return defaults;
    }
  } catch {
    /* Fall through to overwriting defaults. */
  }
  if (typeof store.setItem === 'function') {
    try {
      store.setItem(VISUAL_STORAGE_KEY, JSON.stringify(defaults));
    } catch {
      /* Defaults still apply in memory. */
    }
  }
  return defaults;
}
