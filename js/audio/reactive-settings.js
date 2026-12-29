/*
 * M10 Stage 7 - audio-reactive settings, presets and profile mapping.
 *
 * Kept separate from the engine and interface so persistence, clamping and
 * preset scaling are pure, deterministic and unit-testable. The scene reads a
 * caller-owned profile object that is refreshed in place every frame.
 */

export const REACTIVE_PRESETS = Object.freeze({
  subtle: Object.freeze({
    id: 'subtle',
    label: 'Subtle',
    gain: 0.6,
    pulse: 0.6,
    glint: 0.58,
  }),
  balanced: Object.freeze({
    id: 'balanced',
    label: 'Balanced',
    gain: 0.94,
    pulse: 0.94,
    glint: 0.94,
  }),
  expressive: Object.freeze({
    id: 'expressive',
    label: 'Expressive',
    gain: 1.32,
    pulse: 1.28,
    glint: 1.32,
  }),
});

export const REACTIVE_PRESET_IDS = Object.freeze(Object.keys(REACTIVE_PRESETS));
export const REACTIVE_DEFAULT_PRESET = 'balanced';
export const REACTIVE_DEFAULT_INTENSITY = 0.6;
export const REACTIVE_STORAGE_KEY = 'crystalbloom.audioReactive.v1';

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function normalizeReactivePreset(preset) {
  return typeof preset === 'string' && Object.hasOwn(REACTIVE_PRESETS, preset)
    ? preset
    : REACTIVE_DEFAULT_PRESET;
}

export function normalizeReactiveIntensity(value) {
  if (!Number.isFinite(value)) return REACTIVE_DEFAULT_INTENSITY;
  return Math.round(clamp(value, 0, 1) * 100) / 100;
}

export function normalizeReactiveSettings(input) {
  const source = input && typeof input === 'object' ? input : {};
  return {
    enabled: typeof source.enabled === 'boolean' ? source.enabled : true,
    preset: normalizeReactivePreset(source.preset),
    intensity: normalizeReactiveIntensity(source.intensity),
  };
}

export function createReactiveSettings(overrides = {}) {
  return normalizeReactiveSettings({
    enabled: true,
    preset: REACTIVE_DEFAULT_PRESET,
    intensity: REACTIVE_DEFAULT_INTENSITY,
    ...overrides,
  });
}

function resolveStorage(storage) {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadReactiveSettings(storage) {
  const store = resolveStorage(storage);
  if (!store || typeof store.getItem !== 'function') {
    return createReactiveSettings();
  }
  try {
    const raw = store.getItem(REACTIVE_STORAGE_KEY);
    if (!raw) return createReactiveSettings();
    return normalizeReactiveSettings(JSON.parse(raw));
  } catch {
    return createReactiveSettings();
  }
}

export function saveReactiveSettings(storage, settings) {
  const store = resolveStorage(storage);
  const normalized = normalizeReactiveSettings(settings);
  if (!store || typeof store.setItem !== 'function') return false;
  try {
    store.setItem(REACTIVE_STORAGE_KEY, JSON.stringify(normalized));
    return true;
  } catch {
    return false;
  }
}

export function reactivePresetFor(settings) {
  const preset = settings && settings.preset;
  return REACTIVE_PRESETS[preset] || REACTIVE_PRESETS[REACTIVE_DEFAULT_PRESET];
}

export function createReactiveProfile() {
  return {
    active: false,
    amount: 0,
    bass: 0,
    lowMid: 0,
    mid: 0,
    high: 0,
    loudness: 0,
    intensity: 0,
    pulse: 0,
    highPulse: 0,
    sparkle: 0,
    lowDetail: false,
    density: 1,
  };
}

/**
 * Analysis cadence tier for the current render quality. Explicit High/Medium/
 * Low modes select the matching tier; Auto also steps down on compact
 * viewports so phones and small tablets spend less time in the analyser.
 */
export function reactiveQualityTier({
  density = 1,
  mode = 'auto',
  width = 1440,
  height = 900,
} = {}) {
  const level = Number.isFinite(density) ? density : 1;
  if (level <= 0.55) return 'low';
  if (level <= 0.8) return 'medium';
  if (mode === 'auto') {
    const shortestSide = Math.min(
      Number.isFinite(width) && width > 0 ? width : Infinity,
      Number.isFinite(height) && height > 0 ? height : Infinity,
    );
    if (shortestSide <= 480) return 'low';
    if (shortestSide <= 820) return 'medium';
  }
  return 'high';
}

/**
 * Maps the latest smoothed analysis values through settings, preset, reduced
 * motion and quality into the shared visual profile. No allocations.
 */
export function applyReactiveProfile(
  out,
  analysis,
  settings,
  reduceMotion = false,
  density = 1,
) {
  if (!out) return out;
  out.active = false;
  out.amount = 0;
  out.bass = 0;
  out.lowMid = 0;
  out.mid = 0;
  out.high = 0;
  out.loudness = 0;
  out.intensity = 0;
  out.pulse = 0;
  out.highPulse = 0;
  out.sparkle = 0;
  out.lowDetail = density <= 0.6;
  out.density = density;

  if (reduceMotion || !settings || settings.enabled === false || !analysis) {
    return out;
  }
  if (analysis.available === false) return out;

  const preset = reactivePresetFor(settings);
  const level = normalizeReactiveIntensity(settings.intensity);
  const amount = level * preset.gain;
  out.amount = amount;
  out.bass = clamp((analysis.bass || 0) * amount, 0, 1.4);
  out.lowMid = clamp((analysis.lowMid || 0) * amount, 0, 1.4);
  out.mid = clamp((analysis.mid || 0) * amount, 0, 1.4);
  out.high = clamp((analysis.high || 0) * amount * preset.glint, 0, 1.5);
  out.loudness = clamp((analysis.loudness || 0) * amount, 0, 1.4);
  out.intensity = clamp((analysis.intensity || 0) * amount, 0, 1.4);
  out.pulse = clamp((analysis.pulse || 0) * amount * preset.pulse, 0, 1.6);
  out.highPulse = clamp(
    (analysis.highPulse || 0) * amount * preset.glint,
    0,
    1.6,
  );
  out.sparkle = clamp(out.high * 0.7 + out.highPulse * 0.55, 0, 1.5);
  out.active =
    out.bass +
      out.lowMid +
      out.mid +
      out.high +
      out.loudness +
      out.intensity +
      out.pulse +
      out.highPulse >
    0.0015;
  return out;
}
