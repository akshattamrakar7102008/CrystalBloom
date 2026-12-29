/*
 * M10 Stage 7 - lightweight, allocation-free audio analysis.
 *
 * The engine owns a real Web Audio AnalyserNode and feeds byte frequency and
 * time-domain buffers into `updateAnalysis`. This module contains only the
 * pure maths: band extraction, perceptual normalisation, asymmetric smoothing,
 * loudness/intensity and transient pulse tracking. Everything writes into a
 * caller-owned state object so rendering and UI loops never allocate.
 */

export const ANALYSIS_BANDS = Object.freeze({
  bass: Object.freeze([30, 180]),
  lowMid: Object.freeze([180, 520]),
  mid: Object.freeze([520, 2200]),
  high: Object.freeze([2200, 10000]),
});

/*
 * Cadence stays inside the 10-20 Hz band requested for reactive updates.
 * Lower quality tiers shrink the FFT, widen the sampling stride and skip the
 * time-domain pass, which cuts per-update work without freezing reactions.
 */
export const ANALYSIS_QUALITY = Object.freeze({
  high: Object.freeze({
    intervalMs: 50,
    fftSize: 1024,
    smoothing: 0.55,
    stride: 1,
    useTimeDomain: true,
  }),
  medium: Object.freeze({
    intervalMs: 64,
    fftSize: 1024,
    smoothing: 0.6,
    stride: 2,
    useTimeDomain: true,
  }),
  low: Object.freeze({
    intervalMs: 100,
    fftSize: 512,
    smoothing: 0.68,
    stride: 3,
    useTimeDomain: false,
  }),
});

export const ANALYSIS_QUALITY_TIERS = Object.freeze(
  Object.keys(ANALYSIS_QUALITY),
);

export const ANALYSIS_TUNING = Object.freeze({
  gains: Object.freeze({
    bass: 1.55,
    lowMid: 2.15,
    mid: 2.5,
    high: 3.3,
  }),
  curve: 0.9,
  bassAttackSeconds: 0.035,
  bassReleaseSeconds: 0.26,
  lowMidAttackSeconds: 0.05,
  lowMidReleaseSeconds: 0.28,
  midAttackSeconds: 0.045,
  midReleaseSeconds: 0.26,
  highAttackSeconds: 0.035,
  highReleaseSeconds: 0.24,
  loudnessAttackSeconds: 0.07,
  loudnessReleaseSeconds: 0.32,
  intensityAttackSeconds: 0.05,
  intensityReleaseSeconds: 0.3,
  pulseTauSeconds: 0.17,
  pulseThreshold: 0.035,
  pulseGain: 3.4,
  highPulseTauSeconds: 0.12,
  highPulseThreshold: 0.02,
  highPulseGain: 2.6,
  timeDomainGain: 2.35,
  loudnessSpectralWeight: 0.58,
  loudnessTimeWeight: 0.42,
  noiseFloor: 3,
  silenceEpsilon: 0.0012,
});

const FALLBACK_SAMPLE_RATE = 48000;
const FALLBACK_FFT_SIZE = 1024;

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function normalizeAnalysisQuality(tier) {
  return typeof tier === 'string' && Object.hasOwn(ANALYSIS_QUALITY, tier)
    ? tier
    : 'high';
}

export function analysisQualityConfig(tier) {
  return ANALYSIS_QUALITY[normalizeAnalysisQuality(tier)];
}

/** Empty reusable analysis state. UI reads these fields without allocation. */
export function createAnalysisState() {
  return {
    available: true,
    ready: false,
    playbackActive: false,
    settled: true,
    quality: 'high',
    sampleRate: 0,
    fftSize: 0,
    ranges: null,
    bass: 0,
    lowMid: 0,
    mid: 0,
    high: 0,
    loudness: 0,
    intensity: 0,
    pulse: 0,
    highPulse: 0,
  };
}

/**
 * Maps the musical bands onto inclusive FFT bin ranges. Called only when the
 * sample rate or FFT size changes; the result is cached on the state object.
 */
export function computeBandRanges(sampleRate, fftSize) {
  const rate =
    Number.isFinite(sampleRate) && sampleRate > 0
      ? sampleRate
      : FALLBACK_SAMPLE_RATE;
  const size =
    Number.isFinite(fftSize) && fftSize >= 32
      ? Math.floor(fftSize)
      : FALLBACK_FFT_SIZE;
  const binCount = Math.floor(size / 2);
  const maxBin = Math.max(1, binCount - 1);
  const binHz = rate / size;

  const range = ([lowHz, highHz]) => {
    const start = clamp(Math.round(lowHz / binHz), 1, maxBin);
    const end = clamp(Math.round(highHz / binHz), start, maxBin);
    return Object.freeze({ start, end });
  };

  return Object.freeze({
    bass: range(ANALYSIS_BANDS.bass),
    lowMid: range(ANALYSIS_BANDS.lowMid),
    mid: range(ANALYSIS_BANDS.mid),
    high: range(ANALYSIS_BANDS.high),
  });
}

export function ensureBandRanges(state, sampleRate, fftSize) {
  if (!state) return null;
  if (
    state.ranges &&
    state.sampleRate === sampleRate &&
    state.fftSize === fftSize
  ) {
    return state.ranges;
  }
  state.sampleRate = sampleRate;
  state.fftSize = fftSize;
  state.ranges = computeBandRanges(sampleRate, fftSize);
  return state.ranges;
}

export function setAnalysisQuality(state, tier) {
  if (!state) return 'high';
  const normalized = normalizeAnalysisQuality(tier);
  state.quality = normalized;
  return normalized;
}

/** Average byte magnitude in a bin range, normalised to 0..1. */
export function measureBand(data, range, stride = 1, noiseFloor = 0) {
  if (!data || !range || !(data.length > 0)) return 0;
  const end = Math.min(range.end, data.length - 1);
  const start = Math.min(range.start, end);
  const step = Math.max(1, Math.floor(stride));
  let sum = 0;
  let count = 0;
  for (let i = start; i <= end; i += step) {
    const value = data[i] - noiseFloor;
    if (value > 0) sum += value;
    count += 1;
  }
  if (count === 0) return 0;
  return clamp(sum / (count * (255 - noiseFloor)), 0, 1);
}

/** Perceptual normalisation: lift quiet bands, then softly compress peaks. */
export function normalizeBand(raw, gain, curve = ANALYSIS_TUNING.curve) {
  const value = clamp(raw, 0, 1) * gain;
  if (value <= 0) return 0;
  return clamp(Math.pow(Math.min(1, value), curve), 0, 1);
}

export function smoothValue(current, target, dt, attack, release) {
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
  if (step <= 0) return current;
  const tau = target > current ? attack : release;
  const safeTau = Number.isFinite(tau) && tau > 0 ? tau : 0.05;
  const blend = 1 - Math.exp(-step / safeTau);
  return current + (target - current) * blend;
}

function measureRms(timeData) {
  if (!timeData || !(timeData.length > 0)) return 0;
  let sum = 0;
  for (let i = 0; i < timeData.length; i += 1) {
    const value = (timeData[i] - 128) / 128;
    sum += value * value;
  }
  const rms = Math.sqrt(sum / timeData.length);
  return clamp(rms * ANALYSIS_TUNING.timeDomainGain, 0, 1);
}

/**
 * Advances the analysis state by one analyser read.
 *
 * `state.sampleRate` / `state.fftSize` are configured by the engine when the
 * AnalyserNode changes; `frequencyData` is a live Uint8Array reused per tick.
 */
export function updateAnalysis(
  state,
  frequencyData,
  timeDomainData,
  dt,
  options = {},
) {
  if (!state) return null;
  if (!frequencyData || frequencyData.length < 2) {
    settleAnalysis(state, dt);
    return state;
  }

  const tier = normalizeAnalysisQuality(state.quality);
  const config = ANALYSIS_QUALITY[tier];
  const tuning = ANALYSIS_TUNING;
  const fftSize = state.fftSize > 0 ? state.fftSize : frequencyData.length * 2;
  const sampleRate = state.sampleRate > 0 ? state.sampleRate : FALLBACK_SAMPLE_RATE;
  const ranges = ensureBandRanges(state, sampleRate, fftSize);
  const stride = config.stride;
  const floor = tuning.noiseFloor;

  const bassTarget = normalizeBand(
    measureBand(frequencyData, ranges.bass, stride, floor),
    tuning.gains.bass,
  );
  const lowMidTarget = normalizeBand(
    measureBand(frequencyData, ranges.lowMid, stride, floor),
    tuning.gains.lowMid,
  );
  const midTarget = normalizeBand(
    measureBand(frequencyData, ranges.mid, stride, floor),
    tuning.gains.mid,
  );
  const highTarget = normalizeBand(
    measureBand(frequencyData, ranges.high, stride, floor),
    tuning.gains.high,
  );

  const spectral =
    bassTarget * 0.34 +
    lowMidTarget * 0.24 +
    midTarget * 0.24 +
    highTarget * 0.18;
  const timeRms = config.useTimeDomain && timeDomainData ? measureRms(timeDomainData) : 0;
  const loudnessTarget = clamp(
    config.useTimeDomain && timeDomainData
      ? spectral * tuning.loudnessSpectralWeight +
          timeRms * tuning.loudnessTimeWeight
      : spectral,
    0,
    1,
  );
  const intensityTarget = clamp(
    bassTarget * 0.3 +
      lowMidTarget * 0.2 +
      midTarget * 0.24 +
      highTarget * 0.12 +
      loudnessTarget * 0.24,
    0,
    1,
  );

  /* Transient detection compares the fresh target with the smoothed body:
     only energy that genuinely rises above the current level fires a pulse. */
  const loudRise = loudnessTarget - state.loudness;
  const bassRise = bassTarget - state.bass;
  const pulseRise = Math.max(loudRise, bassRise * 0.9);
  const pulseTarget =
    pulseRise > tuning.pulseThreshold
      ? clamp((pulseRise - tuning.pulseThreshold) * tuning.pulseGain, 0, 1)
      : 0;

  const highRise = highTarget - state.high;
  const highPulseTarget =
    highRise > tuning.highPulseThreshold
      ? clamp((highRise - tuning.highPulseThreshold) * tuning.highPulseGain, 0, 1)
      : 0;

  const step = clamp(dt, 0.001, 0.25);

  state.bass = clamp(
    smoothValue(
      state.bass,
      bassTarget,
      step,
      tuning.bassAttackSeconds,
      tuning.bassReleaseSeconds,
    ),
    0,
    1,
  );
  state.lowMid = clamp(
    smoothValue(
      state.lowMid,
      lowMidTarget,
      step,
      tuning.lowMidAttackSeconds,
      tuning.lowMidReleaseSeconds,
    ),
    0,
    1,
  );
  state.mid = clamp(
    smoothValue(
      state.mid,
      midTarget,
      step,
      tuning.midAttackSeconds,
      tuning.midReleaseSeconds,
    ),
    0,
    1,
  );
  state.high = clamp(
    smoothValue(
      state.high,
      highTarget,
      step,
      tuning.highAttackSeconds,
      tuning.highReleaseSeconds,
    ),
    0,
    1,
  );
  state.loudness = clamp(
    smoothValue(
      state.loudness,
      loudnessTarget,
      step,
      tuning.loudnessAttackSeconds,
      tuning.loudnessReleaseSeconds,
    ),
    0,
    1,
  );
  state.intensity = clamp(
    smoothValue(
      state.intensity,
      intensityTarget,
      step,
      tuning.intensityAttackSeconds,
      tuning.intensityReleaseSeconds,
    ),
    0,
    1,
  );

  const pulseDecay = Math.exp(-step / tuning.pulseTauSeconds);
  const highPulseDecay = Math.exp(-step / tuning.highPulseTauSeconds);
  state.pulse = clamp(
    Math.max(pulseTarget, state.pulse * pulseDecay),
    0,
    1,
  );
  state.highPulse = clamp(
    Math.max(highPulseTarget, state.highPulse * highPulseDecay),
    0,
    1,
  );

  state.playbackActive = options.active !== false;
  state.settled = false;
  return state;
}

/**
 * Decays all values to silence when playback pauses, mutes, hides or stops.
 * Returns true once the state has settled to exact zero.
 */
export function settleAnalysis(state, dt, immediate = false) {
  if (!state) return true;
  if (immediate || !(Number.isFinite(dt) && dt > 0)) {
    resetAnalysis(state);
    return true;
  }

  const tuning = ANALYSIS_TUNING;
  const step = clamp(dt, 0.001, 0.25);
  state.bass = smoothValue(state.bass, 0, step, tuning.bassReleaseSeconds, tuning.bassReleaseSeconds);
  state.lowMid = smoothValue(state.lowMid, 0, step, tuning.lowMidReleaseSeconds, tuning.lowMidReleaseSeconds);
  state.mid = smoothValue(state.mid, 0, step, tuning.midReleaseSeconds, tuning.midReleaseSeconds);
  state.high = smoothValue(state.high, 0, step, tuning.highReleaseSeconds, tuning.highReleaseSeconds);
  state.loudness = smoothValue(
    state.loudness,
    0,
    step,
    tuning.loudnessReleaseSeconds,
    tuning.loudnessReleaseSeconds,
  );
  state.intensity = smoothValue(
    state.intensity,
    0,
    step,
    tuning.intensityReleaseSeconds,
    tuning.intensityReleaseSeconds,
  );
  state.pulse *= Math.exp(-step / tuning.pulseTauSeconds);
  state.highPulse *= Math.exp(-step / tuning.highPulseTauSeconds);
  state.playbackActive = false;

  const epsilon = tuning.silenceEpsilon;
  const settled =
    state.bass < epsilon &&
    state.lowMid < epsilon &&
    state.mid < epsilon &&
    state.high < epsilon &&
    state.loudness < epsilon &&
    state.intensity < epsilon &&
    state.pulse < epsilon &&
    state.highPulse < epsilon;
  if (settled) {
    resetAnalysis(state);
    return true;
  }
  state.settled = false;
  return false;
}

/** Zeroes reactive values immediately while preserving capability metadata. */
export function resetAnalysis(state) {
  if (!state) return;
  state.bass = 0;
  state.lowMid = 0;
  state.mid = 0;
  state.high = 0;
  state.loudness = 0;
  state.intensity = 0;
  state.pulse = 0;
  state.highPulse = 0;
  state.playbackActive = false;
  state.settled = true;
}
