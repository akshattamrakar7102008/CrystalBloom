import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  ANALYSIS_BANDS,
  ANALYSIS_QUALITY,
  ANALYSIS_QUALITY_TIERS,
  ANALYSIS_TUNING,
  analysisQualityConfig,
  computeBandRanges,
  createAnalysisState,
  ensureBandRanges,
  measureBand,
  normalizeAnalysisQuality,
  normalizeBand,
  resetAnalysis,
  setAnalysisQuality as setAnalysisStateQuality,
  settleAnalysis,
  smoothValue,
  updateAnalysis,
} from '../js/audio/audio-analysis.js';
import {
  REACTIVE_DEFAULT_INTENSITY,
  REACTIVE_DEFAULT_PRESET,
  REACTIVE_PRESETS,
  REACTIVE_PRESET_IDS,
  REACTIVE_STORAGE_KEY,
  applyReactiveProfile,
  createReactiveProfile,
  createReactiveSettings,
  loadReactiveSettings,
  normalizeReactiveIntensity,
  normalizeReactivePreset,
  normalizeReactiveSettings,
  reactivePresetFor,
  saveReactiveSettings,
} from '../js/audio/reactive-settings.js';
import { SOUNDTRACKS } from '../js/audio/soundtracks.js';
import { createMusicEngine } from '../js/audio/music-engine.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(ROOT, relative), 'utf8');
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function close(actual, expected, message = 'values differ', epsilon = 1e-6) {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `${message}: expected ${expected}, received ${actual}`,
  );
}

/* -------------------------------------------------------------------------- */
/*  Pure analysis maths                                                       */
/* -------------------------------------------------------------------------- */

test('band ranges map musical frequencies onto valid FFT bins for every standard sample rate', () => {
  for (const sampleRate of [44100, 48000, 96000]) {
    for (const fftSize of [512, 1024, 2048]) {
      const ranges = computeBandRanges(sampleRate, fftSize);
      const maxBin = fftSize / 2 - 1;
      for (const key of ['bass', 'lowMid', 'mid', 'high']) {
        const range = ranges[key];
        assert.ok(Number.isInteger(range.start));
        assert.ok(Number.isInteger(range.end));
        assert.ok(range.start >= 1 && range.start <= maxBin);
        assert.ok(range.end >= range.start && range.end <= maxBin);
      }
      assert.ok(ranges.bass.end <= ranges.lowMid.start + 1);
      assert.ok(ranges.lowMid.end <= ranges.mid.start + 1);
      assert.ok(ranges.mid.end <= ranges.high.start + 1);
      const binHz = sampleRate / fftSize;
      const bass = ranges.bass;
      assert.ok(bass.start * binHz >= Math.min(20, binHz));
      assert.ok(
        bass.start * binHz <= ANALYSIS_BANDS.bass[1] || bass.start === 1,
        'coarse FFTs fall back to the first valid bin',
      );
      assert.ok(bass.end * binHz >= Math.min(ANALYSIS_BANDS.bass[0], binHz));
    }
  }
  const malformed = computeBandRanges(0, 4);
  assert.ok(malformed.high.end >= malformed.bass.start);
  assert.equal(Object.isFrozen(malformed), true);
});

test('measureBand averages with stride, respects noise floor and clamps cleanly', () => {
  const data = new Uint8Array([0, 10, 20, 30, 40, 50, 60, 70]);
  close(measureBand(data, { start: 0, end: 3 }, 1, 0), 15 / 255);
  close(measureBand(data, { start: 1, end: 5 }, 2, 0), (10 + 30 + 50) / (3 * 255));
  close(measureBand(data, { start: 0, end: 3 }, 1, 10), (0 + 0 + 10 + 20) / (4 * 245));
  assert.equal(measureBand(null, { start: 0, end: 3 }), 0);
  assert.equal(measureBand(data, { start: 99, end: 120 }), 70 / 255);
  const loud = new Uint8Array(32).fill(255);
  assert.equal(measureBand(loud, { start: 0, end: 31 }, 1, 0), 1);
});

test('normalizeBand lifts quiet detail, compresses peaks and clamps malformed input', () => {
  const quiet = normalizeBand(0.02, 2.5);
  const medium = normalizeBand(0.2, 2.5);
  const loud = normalizeBand(0.9, 3);
  assert.ok(quiet > 0.02 && quiet < medium);
  assert.ok(medium <= 1 && loud <= 1 && loud > medium);
  assert.equal(normalizeBand(0, 4), 0);
  assert.equal(normalizeBand(Number.NaN, 4), 0);
  assert.equal(normalizeBand(10, 4), 1);
  assert.equal(normalizeBand(-2, 4), 0);
});

test('smoothValue attacks faster than it releases and tolerates zero dt', () => {
  const dt = 0.05;
  const up = smoothValue(0, 1, dt, 0.04, 0.4);
  const down = smoothValue(1, 0, dt, 0.04, 0.4);
  assert.ok(up > 0.5);
  assert.ok(down > 0.8, 'release should lag behind attack');
  assert.equal(smoothValue(0.42, 1, 0, 0.04, 0.4), 0.42);
  assert.equal(smoothValue(0.42, 1, -1, 0.04, 0.4), 0.42);
  close(smoothValue(0, 1, 1, 1, 1), 1 - Math.exp(-1));
});

test('updateAnalysis extracts normalised bands, loudness and intensity in place', () => {
  const state = createAnalysisState();
  state.sampleRate = 48000;
  state.fftSize = 1024;
  const data = new Uint8Array(512);
  const binHz = 48000 / 1024;
  for (let i = 0; i < data.length; i += 1) {
    const hz = i * binHz;
    if (hz >= 30 && hz <= 180) data[i] = 210;
    else if (hz >= 180 && hz <= 520) data[i] = 130;
    else if (hz >= 520 && hz <= 2200) data[i] = 150;
    else if (hz >= 2200 && hz <= 10000) data[i] = 110;
  }
  const time = new Uint8Array(1024);
  for (let i = 0; i < time.length; i += 1) {
    time[i] = 128 + Math.round(Math.sin(i * 0.21) * 70);
  }
  const stateRef = state;
  const rangesRef = ensureBandRanges(state, 48000, 1024);
  for (let i = 0; i < 80; i += 1) {
    const result = updateAnalysis(state, data, time, 0.016, { active: true });
    assert.equal(result, stateRef);
  }
  assert.equal(ensureBandRanges(state, 48000, 1024), rangesRef);
  assert.equal(state.ranges, rangesRef);
  assert.equal(state.playbackActive, true);
  assert.equal(state.settled, false);
  for (const key of ['bass', 'lowMid', 'mid', 'high', 'loudness', 'intensity', 'pulse', 'highPulse']) {
    assert.ok(Number.isFinite(state[key]), `${key} finite`);
    assert.ok(state[key] >= 0 && state[key] <= 1, `${key} clamped to 0..1`);
  }
  assert.ok(state.bass > 0.4, 'strong bass band drives bass');
  assert.ok(state.bass > state.lowMid, 'bass should dominate this synthetic signal');
  assert.ok(state.loudness > 0.2);
  assert.ok(state.intensity > 0.2);
  assert.ok(state.pulse >= 0);
});

test('transient pulses fire on sudden rises and decay smoothly; values clamp on garbage data', () => {
  const state = createAnalysisState();
  state.sampleRate = 48000;
  state.fftSize = 1024;
  const silence = new Uint8Array(512);
  const quietTime = new Uint8Array(1024).fill(128);
  const noise = new Uint8Array(512).fill(255);
  updateAnalysis(state, silence, quietTime, 0.05);
  assert.equal(state.pulse, 0);
  assert.equal(state.loudness, 0);
  const before = state.pulse;
  updateAnalysis(state, noise, new Uint8Array(1024).fill(255), 0.05);
  assert.ok(state.pulse > 0.4, 'loud onset triggers a transient pulse');
  assert.ok(state.pulse > before);
  assert.ok(state.highPulse > 0.2);
  for (const key of ['bass', 'lowMid', 'mid', 'high', 'loudness', 'intensity', 'pulse', 'highPulse']) {
    assert.ok(state[key] >= 0 && state[key] <= 1, `${key} stays clamped`);
  }
  const peak = state.pulse;
  for (let i = 0; i < 6; i += 1) updateAnalysis(state, silence, quietTime, 0.05);
  assert.ok(state.pulse < peak, 'pulse decays after onset');
  assert.ok(state.pulse >= 0);
  /* Non-finite / zero dt input should never poison state. */
  updateAnalysis(state, dataNoise(), dataNoise(), Number.NaN);
  assert.ok(Number.isFinite(state.bass));
  function dataNoise() {
    return new Uint8Array(512).fill(128);
  }
});

test('low quality ignores time-domain data and samples fewer bins than high quality', () => {
  const freq = new Uint8Array(512);
  for (let i = 0; i < freq.length; i += 1) {
    const hz = i * (48000 / 1024);
    if (hz >= 30 && hz <= 180) freq[i] = 190;
    else if (hz >= 180 && hz <= 520) freq[i] = 140;
    else if (hz >= 520 && hz <= 2200) freq[i] = 150;
    else if (hz >= 2200 && hz <= 10000) freq[i] = 120;
  }
  const quietTime = new Uint8Array(1024).fill(128);
  const loudTime = new Uint8Array(1024);
  for (let i = 0; i < loudTime.length; i += 1) {
    loudTime[i] = 128 + Math.round(Math.sin(i * 0.3) * 100);
  }

  const highA = createAnalysisState();
  const highB = createAnalysisState();
  highA.sampleRate = highB.sampleRate = 48000;
  highA.fftSize = highB.fftSize = 1024;
  setAnalysisStateQuality(highA, 'high');
  setAnalysisStateQuality(highB, 'high');
  updateAnalysis(highA, freq, quietTime, 0.05);
  updateAnalysis(highB, freq, loudTime, 0.05);
  assert.ok(highB.loudness > highA.loudness, 'high quality uses time-domain RMS');

  const lowA = createAnalysisState();
  const lowB = createAnalysisState();
  lowA.sampleRate = lowB.sampleRate = 48000;
  lowA.fftSize = lowB.fftSize = 1024;
  setAnalysisStateQuality(lowA, 'low');
  setAnalysisStateQuality(lowB, 'low');
  updateAnalysis(lowA, freq, quietTime, 0.05);
  updateAnalysis(lowB, freq, loudTime, 0.05);
  close(lowA.loudness, lowB.loudness, 'low quality skips time-domain RMS');
  close(lowA.bass, highA.bass, 'low quality still reads spectral bands', 0.02);
});

test('settleAnalysis decays to exact zero and resetAnalysis clears values immediately', () => {
  const state = createAnalysisState();
  state.sampleRate = 48000;
  state.fftSize = 1024;
  const loud = new Uint8Array(512).fill(255);
  for (let i = 0; i < 20; i += 1) {
    updateAnalysis(state, loud, new Uint8Array(1024).fill(255), 0.05);
  }
  assert.ok(state.bass > 0);
  let guard = 0;
  let settled = false;
  while (!settled && guard < 400) {
    settled = settleAnalysis(state, 0.05);
    guard += 1;
  }
  assert.equal(settled, true);
  assert.equal(state.bass, 0);
  assert.equal(state.mid, 0);
  assert.equal(state.pulse, 0);
  assert.equal(state.highPulse, 0);
  assert.equal(state.settled, true);
  assert.equal(state.playbackActive, false);

  updateAnalysis(state, loud, loud, 0.05);
  assert.ok(state.intensity > 0);
  resetAnalysis(state);
  for (const key of ['bass', 'lowMid', 'mid', 'high', 'loudness', 'intensity', 'pulse', 'highPulse']) {
    assert.equal(state[key], 0);
  }
  assert.equal(state.settled, true);
  assert.equal(state.available, true);
  assert.equal(settleAnalysis(state, 0), true);
  assert.equal(updateAnalysis(state, null, null, 0.05).settled, true);
  assert.equal(updateAnalysis(null, loud, loud, 0.05), null);
});

test('analysis quality tiers stay within 10-20 Hz and normalise unknown tiers', () => {
  assert.deepEqual(ANALYSIS_QUALITY_TIERS, ['high', 'medium', 'low']);
  for (const tier of ANALYSIS_QUALITY_TIERS) {
    const config = analysisQualityConfig(tier);
    const hz = 1000 / config.intervalMs;
    assert.ok(hz >= 10 && hz <= 20, `${tier} updates within 10-20 Hz (got ${hz})`);
    assert.ok(config.fftSize === 512 || config.fftSize === 1024);
    assert.ok(config.stride >= 1);
    assert.equal(Object.isFrozen(config), true);
  }
  assert.ok(ANALYSIS_QUALITY.low.fftSize < ANALYSIS_QUALITY.high.fftSize);
  assert.ok(ANALYSIS_QUALITY.low.stride > ANALYSIS_QUALITY.high.stride);
  assert.equal(ANALYSIS_QUALITY.low.useTimeDomain, false);
  assert.equal(normalizeAnalysisQuality('low'), 'low');
  assert.equal(normalizeAnalysisQuality('ultra'), 'high');
  assert.equal(normalizeAnalysisQuality(null), 'high');
  const state = createAnalysisState();
  assert.equal(setAnalysisStateQuality(state, 'medium'), 'medium');
  assert.equal(state.quality, 'medium');
  assert.equal(setAnalysisStateQuality(null, 'low'), 'high');
  assert.equal(ANALYSIS_TUNING.noiseFloor > 0, true);
});

/* -------------------------------------------------------------------------- */
/*  Reactive settings and pure profile mapping                                */
/* -------------------------------------------------------------------------- */

test('reactive settings default to restrained balanced and clamp/normalise input', () => {
  assert.deepEqual(createReactiveSettings(), {
    enabled: true,
    preset: 'balanced',
    intensity: REACTIVE_DEFAULT_INTENSITY,
  });
  assert.equal(REACTIVE_DEFAULT_PRESET, 'balanced');
  for (const id of REACTIVE_PRESET_IDS) {
    assert.ok(REACTIVE_PRESETS[id].label);
    assert.ok(REACTIVE_PRESETS[id].gain > 0);
  }
  assert.ok(REACTIVE_PRESETS.subtle.gain < REACTIVE_PRESETS.balanced.gain);
  assert.ok(REACTIVE_PRESETS.balanced.gain < REACTIVE_PRESETS.expressive.gain);
  assert.equal(normalizeReactivePreset('expressive'), 'expressive');
  assert.equal(normalizeReactivePreset('max'), 'balanced');
  assert.equal(normalizeReactiveIntensity(0.456), 0.46);
  assert.equal(normalizeReactiveIntensity(65), 1);
  assert.equal(normalizeReactiveIntensity(-2), 0);
  assert.equal(normalizeReactiveIntensity(42), 1);
  assert.equal(normalizeReactiveIntensity(Number.NaN), REACTIVE_DEFAULT_INTENSITY);
  assert.deepEqual(normalizeReactiveSettings(null), createReactiveSettings());
  assert.deepEqual(normalizeReactiveSettings({ enabled: 'yes', preset: 'nope', intensity: 9 }), {
    enabled: true,
    preset: 'balanced',
    intensity: 1,
  });
  assert.equal(reactivePresetFor({ preset: 'missing' }).id, 'balanced');
});

test('reactive settings persist safely in localStorage-like storage and survive corruption', () => {
  const store = new Map();
  const storage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  assert.deepEqual(loadReactiveSettings(storage), createReactiveSettings());
  const saved = { enabled: false, preset: 'expressive', intensity: 0.8 };
  assert.equal(saveReactiveSettings(storage, saved), true);
  assert.ok(store.has(REACTIVE_STORAGE_KEY));
  assert.deepEqual(loadReactiveSettings(storage), saved);

  storage.setItem(REACTIVE_STORAGE_KEY, '{not json');
  assert.deepEqual(loadReactiveSettings(storage), createReactiveSettings());
  storage.setItem(REACTIVE_STORAGE_KEY, JSON.stringify({ preset: 'subtle', intensity: 12 }));
  assert.deepEqual(loadReactiveSettings(storage), {
    enabled: true,
    preset: 'subtle',
    intensity: 1,
  });

  const throwing = {
    getItem() {
      throw new Error('denied');
    },
    setItem() {
      throw new Error('quota');
    },
  };
  assert.deepEqual(loadReactiveSettings(throwing), createReactiveSettings());
  assert.equal(saveReactiveSettings(throwing, saved), false);
  assert.equal(saveReactiveSettings(null, saved), false);
});

test('applyReactiveProfile is zero when disabled, reduced-motion or unavailable and scales otherwise', () => {
  const analysis = {
    available: true,
    bass: 0.8,
    lowMid: 0.5,
    mid: 0.6,
    high: 0.4,
    loudness: 0.7,
    intensity: 0.65,
    pulse: 0.5,
    highPulse: 0.3,
  };
  const out = createReactiveProfile();
  const ref = out;
  const settings = { enabled: true, preset: 'balanced', intensity: 0.6 };

  assert.equal(applyReactiveProfile(out, analysis, settings, false, 1), ref);
  assert.equal(out.active, true);
  assert.ok(out.bass > 0 && out.mid > 0 && out.high > 0 && out.pulse > 0);
  assert.ok(out.sparkle > 0);
  assert.equal(out.lowDetail, false);

  for (const [label, args] of [
    ['reduced motion', [analysis, settings, true, 1]],
    ['disabled', [analysis, { ...settings, enabled: false }, false, 1]],
    ['unavailable', [{ ...analysis, available: false }, settings, false, 1]],
    ['no analysis', [null, settings, false, 1]],
    ['no settings', [analysis, null, false, 1]],
  ]) {
    applyReactiveProfile(out, ...args);
    assert.equal(out.active, false, `${label} inactive`);
    for (const key of ['bass', 'lowMid', 'mid', 'high', 'loudness', 'intensity', 'pulse', 'highPulse', 'sparkle']) {
      assert.equal(out[key], 0, `${label} zeroes ${key}`);
    }
  }

  const low = createReactiveProfile();
  applyReactiveProfile(low, analysis, settings, false, 0.5);
  assert.equal(low.lowDetail, true);
  const medium = createReactiveProfile();
  applyReactiveProfile(medium, analysis, settings, false, 0.75);
  assert.equal(medium.lowDetail, false);

  const subtle = createReactiveProfile();
  const expressive = createReactiveProfile();
  applyReactiveProfile(subtle, analysis, { enabled: true, preset: 'subtle', intensity: 0.6 }, false, 1);
  applyReactiveProfile(expressive, analysis, { enabled: true, preset: 'expressive', intensity: 0.6 }, false, 1);
  assert.ok(expressive.mid > subtle.mid);
  assert.ok(expressive.sparkle > subtle.sparkle);

  const louder = createReactiveProfile();
  applyReactiveProfile(louder, analysis, { enabled: true, preset: 'balanced', intensity: 1 }, false, 1);
  const softer = createReactiveProfile();
  applyReactiveProfile(softer, analysis, { enabled: true, preset: 'balanced', intensity: 0.2 }, false, 1);
  assert.ok(louder.bass > softer.bass);

  /* Extreme analysis input clamps to the profile ceiling. */
  const hot = createReactiveProfile();
  applyReactiveProfile(
    hot,
    { ...analysis, bass: 9, mid: 9, high: 9, intensity: 9, pulse: 9, highPulse: 9 },
    { enabled: true, preset: 'expressive', intensity: 1 },
    false,
    1,
  );
  assert.ok(hot.bass <= 1.4);
  assert.ok(hot.mid <= 1.4);
  assert.ok(hot.high <= 1.5);
  assert.ok(hot.sparkle <= 1.5);
});

/* -------------------------------------------------------------------------- */
/*  Engine integration with a fake Web Audio graph                            */
/* -------------------------------------------------------------------------- */

class FakeAudio {
  constructor(resources) {
    this.resources = resources;
    this.listeners = new Map();
    this._src = '';
    this.preload = '';
    this.loop = false;
    this.volume = 1;
    this.muted = false;
    this.playbackRate = 1;
    this.paused = true;
    this.currentTime = 0;
    this.duration = Number.NaN;
    this.readyState = 0;
    this.seeking = false;
    this.playCalls = 0;
    this.pauseCalls = 0;
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) {
    if (!this.listeners.has(type)) return;
    this.listeners.get(type).delete(fn);
  }
  emit(type) {
    const list = this.listeners.get(type);
    if (!list) return;
    for (const fn of [...list]) fn.call(this, { type });
  }
  get src() {
    return this._src;
  }
  set src(value) {
    this._src = value;
    this.readyState = 0;
    this.duration = Number.NaN;
    const resource = this.resources.get(value);
    if (!resource) return;
    queueMicrotask(() => {
      if (this._src !== value) return;
      if (resource.error) {
        this.emit('error');
        return;
      }
      this.duration = resource.duration;
      this.readyState = 1;
      this.emit('loadedmetadata');
      if (this.preload === 'auto') {
        this.readyState = 4;
        this.emit('canplay');
      }
    });
  }
  removeAttribute(name) {
    if (name === 'src') this._src = '';
  }
  load() {
    if (!this._src) this.readyState = 0;
  }
  play() {
    this.playCalls += 1;
    this.paused = false;
    this.emit('play');
    return Promise.resolve();
  }
  pause() {
    this.pauseCalls += 1;
    if (!this.paused) {
      this.paused = true;
      this.emit('pause');
    }
  }
}

class FakeAnalyser {
  constructor(context) {
    this.context = context;
    this._fftSize = 2048;
    this._frequency = new Uint8Array(1024);
    this._time = new Uint8Array(2048);
    this.smoothingTimeConstant = 0.8;
    this.minDecibels = -100;
    this.maxDecibels = -30;
    this.destinations = [];
    this.frequencyReads = 0;
    this.timeReads = 0;
  }
  get fftSize() {
    return this._fftSize;
  }
  set fftSize(value) {
    this._fftSize = value;
    this._frequency = new Uint8Array(value / 2);
    this._time = new Uint8Array(value);
  }
  get frequencyBinCount() {
    return this._fftSize / 2;
  }
  connect(destination) {
    this.destinations.push(destination);
  }
  getByteFrequencyData(array) {
    this.frequencyReads += 1;
    this.context.fillFrequency(array);
  }
  getByteTimeDomainData(array) {
    this.timeReads += 1;
    this.context.fillTime(array);
  }
}

class FakeAudioContext {
  constructor(options = {}) {
    this.state = 'suspended';
    this.sampleRate = 48000;
    this.destination = { name: 'destination' };
    this.analyser = new FakeAnalyser(this);
    this.resumeCalls = 0;
    this.closeCalls = 0;
    this.sources = [];
    this.level = options.level !== undefined ? options.level : 0.85;
    this.failCreateSource = Boolean(options.failCreateSource);
    this.failReads = Boolean(options.failReads);
    this.failCreateAnalyser = Boolean(options.failCreateAnalyser);
  }
  createAnalyser() {
    if (this.failCreateAnalyser) throw new Error('no analyser');
    return this.analyser;
  }
  createMediaElementSource(audio) {
    if (this.failCreateSource) throw new Error('no source');
    if (audio.__boundSource) throw new Error('element already bound');
    audio.__boundSource = true;
    const source = {
      audio,
      connected: [],
      disconnectCalls: 0,
      connect(node) {
        this.connected.push(node);
      },
      disconnect() {
        this.disconnectCalls += 1;
      },
    };
    this.sources.push(source);
    return source;
  }
  resume() {
    this.resumeCalls += 1;
    this.state = 'running';
    return Promise.resolve();
  }
  close() {
    this.closeCalls += 1;
    this.state = 'closed';
    return Promise.resolve();
  }
  fillFrequency(array) {
    if (this.failReads) throw new Error('read failed');
    const binHz = this.sampleRate / this.analyser.fftSize;
    for (let i = 0; i < array.length; i += 1) {
      const hz = i * binHz;
      let value = 0;
      if (hz >= 30 && hz <= 180) value = 205 * this.level;
      else if (hz >= 180 && hz <= 520) value = 140 * this.level;
      else if (hz >= 520 && hz <= 2200) value = 160 * this.level;
      else if (hz >= 2200 && hz <= 10000) value = 130 * this.level;
      array[i] = Math.round(Math.min(255, value));
    }
  }
  fillTime(array) {
    if (this.failReads) throw new Error('read failed');
    const amplitude = 68 * this.level;
    for (let i = 0; i < array.length; i += 1) {
      array[i] = Math.max(0, Math.min(255, Math.round(128 + Math.sin(i * 0.19) * amplitude)));
    }
  }
}

function makeEventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      if (listeners.has(type)) listeners.get(type).delete(fn);
    },
    dispatch(type) {
      const list = listeners.get(type);
      if (!list) return;
      for (const fn of [...list]) fn({ type });
    },
  };
}

function createEngineHarness(options = {}) {
  const resources = new Map();
  for (const track of SOUNDTRACKS) {
    resources.set(track.src, { duration: track.duration, error: false });
  }
  const audios = [];
  const contexts = [];
  let now = options.startNow || 1000;
  let hidden = false;
  const ContextClass = options.ContextClass === undefined
    ? class extends FakeAudioContext {
        constructor() {
          super(options.contextOptions || {});
          contexts.push(this);
        }
      }
    : options.ContextClass;
  const engine = createMusicEngine({
    metadataTimeoutMs: 0,
    fadeOutMs: 0,
    fadeInMs: 0,
    fadeSwitchMs: 0,
    previewFadeInMs: 0,
    previewFadeOutMs: 0,
    previewPollMs: 5,
    initialVolume: options.initialVolume,
    AudioContext: ContextClass,
    now: () => now,
    documentRef: makeEventTarget(),
    windowRef: makeEventTarget(),
    getHidden: () => hidden,
    createObjectURL(file) {
      const url = `blob:test/${audios.length + 1}`;
      resources.set(url, { duration: file.testDuration || 30, error: false });
      return url;
    },
    revokeObjectURL(url) {
      resources.delete(url);
    },
    createAudio() {
      const audio = new FakeAudio(resources);
      audios.push(audio);
      return audio;
    },
  });
  return {
    engine,
    audios,
    contexts,
    resources,
    advance(ms) {
      now += ms;
    },
    get now() {
      return now;
    },
    setHidden(value) {
      hidden = Boolean(value);
    },
  };
}

function clockState(overrides = {}) {
  return {
    storyTime: 0,
    ambientTime: 0,
    cycleIndex: 0,
    paused: false,
    speed: 1,
    ...overrides,
  };
}

function mp3(overrides = {}) {
  return {
    name: 'custom.mp3',
    type: 'audio/mpeg',
    size: 20480,
    testDuration: 30,
    ...overrides,
  };
}

async function playBuiltin(harness, id = SOUNDTRACKS[0].id) {
  const loaded = await harness.engine.loadBuiltin(id);
  assert.equal(loaded.ok, true);
  harness.engine.setPlaying(true);
  harness.engine.sync(clockState());
  await flush();
  await flush();
}

async function tick(harness, ms = 50, state = clockState()) {
  harness.advance(ms);
  harness.engine.sync(state);
  await flush();
}

test('engine lazily creates one AudioContext/AnalyserNode and feeds smoothed analysis while playing', async () => {
  const harness = createEngineHarness();
  assert.equal(harness.contexts.length, 0, 'no context before a playback gesture');
  const loaded = await harness.engine.loadBuiltin(SOUNDTRACKS[0].id);
  assert.equal(loaded.ok, true);
  assert.equal(harness.contexts.length, 0, 'loading alone does not create a context');

  harness.engine.setPlaying(true);
  harness.engine.sync(clockState());
  await flush();
  await flush();
  assert.equal(harness.contexts.length, 1);
  const ctx = harness.contexts[0];
  assert.equal(ctx.state, 'running');
  assert.equal(ctx.analyser.destinations.length, 1);
  assert.equal(ctx.analyser.destinations[0], ctx.destination);
  assert.equal(ctx.sources.length, 1);
  assert.equal(ctx.sources[0].connected[0], ctx.analyser);
  assert.equal(ctx.sources[0].audio, harness.audios[0]);

  for (let i = 0; i < 8; i += 1) await tick(harness, 50);
  const analysis = harness.engine.getAnalysis();
  assert.equal(analysis, harness.engine.snapshot().analysis);
  assert.equal(analysis.available, true);
  assert.equal(analysis.playbackActive, true);
  assert.equal(analysis.settled, false);
  assert.ok(analysis.bass > 0.3, `bass should be audible, got ${analysis.bass}`);
  assert.ok(analysis.mid > 0.2, `mid should be audible, got ${analysis.mid}`);
  assert.ok(analysis.high > 0.3, `high should be audible, got ${analysis.high}`);
  assert.ok(analysis.loudness > 0.2);
  assert.ok(analysis.intensity > 0.2);
  assert.ok(ctx.analyser.frequencyReads > 0);
  assert.ok(ctx.analyser.timeReads > 0);
  assert.equal(ctx.analyser.fftSize, ANALYSIS_QUALITY.high.fftSize);
  harness.engine.dispose();
});

test('analysis cadence follows high/medium/low quality tiers without reallocating contexts', async () => {
  const harness = createEngineHarness();
  await playBuiltin(harness);
  const ctx = harness.contexts[0];
  assert.equal(harness.engine.setAnalysisQuality('high'), 'high');
  assert.equal(ctx.analyser.fftSize, 1024);

  const frame = 1000 / 60;
  async function measure(ms) {
    const startReads = ctx.analyser.frequencyReads;
    const startTimeReads = ctx.analyser.timeReads;
    const steps = Math.round(ms / frame);
    for (let i = 0; i < steps; i += 1) await tick(harness, frame);
    return {
      reads: ctx.analyser.frequencyReads - startReads,
      timeReads: ctx.analyser.timeReads - startTimeReads,
      seconds: (steps * frame) / 1000,
    };
  }

  const high = await measure(1600);
  const highHz = high.reads / high.seconds;
  assert.ok(highHz >= 17 && highHz <= 21, `high cadence ~20 Hz, got ${highHz}`);
  assert.ok(high.timeReads > 0);

  harness.engine.setAnalysisQuality('medium');
  assert.equal(ctx.analyser.fftSize, 1024);
  const medium = await measure(1600);
  const mediumHz = medium.reads / medium.seconds;
  assert.ok(mediumHz >= 13 && mediumHz <= 17, `medium cadence ~15 Hz, got ${mediumHz}`);

  harness.engine.setAnalysisQuality('low');
  assert.equal(ctx.analyser.fftSize, 512);
  const low = await measure(1600);
  const lowHz = low.reads / low.seconds;
  assert.ok(lowHz >= 9 && lowHz <= 12, `low cadence ~10 Hz, got ${lowHz}`);
  assert.equal(low.timeReads, 0, 'low quality skips the time-domain pass');
  assert.equal(harness.contexts.length, 1, 'one shared context for every tier');
  assert.equal(harness.engine.getAnalysis().quality, 'low');
  assert.equal(harness.engine.setAnalysisQuality('bogus'), 'high');
  harness.engine.dispose();
});

test('engine analysis settles on pause, mute, silence and hidden tab, then recovers', async () => {
  const harness = createEngineHarness();
  await playBuiltin(harness);
  for (let i = 0; i < 10; i += 1) await tick(harness, 50);
  const analysis = harness.engine.getAnalysis();
  assert.ok(analysis.bass > 0.3);

  /* Pause. */
  harness.engine.setPlaying(false);
  harness.engine.sync(clockState());
  for (let i = 0; i < 120; i += 1) await tick(harness, 50);
  assert.equal(analysis.settled, true);
  assert.equal(analysis.bass, 0);
  assert.equal(analysis.playbackActive, false);

  /* Resume, then mute. */
  harness.engine.setPlaying(true);
  harness.engine.sync(clockState());
  await flush();
  for (let i = 0; i < 10; i += 1) await tick(harness, 50);
  assert.ok(analysis.bass > 0.3, 'resumes analysing after pause');
  harness.engine.setMuted(true);
  for (let i = 0; i < 120; i += 1) await tick(harness, 50);
  assert.equal(analysis.settled, true);
  assert.equal(analysis.bass, 0);

  /* Unmute, then volume zero. */
  harness.engine.setMuted(false);
  for (let i = 0; i < 10; i += 1) await tick(harness, 50);
  assert.ok(analysis.bass > 0.3);
  harness.engine.setVolume(0);
  for (let i = 0; i < 120; i += 1) await tick(harness, 50);
  assert.equal(analysis.settled, true);
  harness.engine.setVolume(0.7);
  for (let i = 0; i < 10; i += 1) await tick(harness, 50);
  assert.ok(analysis.bass > 0.3);

  /* Hidden tab resets immediately and does not read the analyser. */
  harness.setHidden(true);
  const readsBefore = harness.contexts[0].analyser.frequencyReads;
  await tick(harness, 50);
  assert.equal(analysis.settled, true);
  assert.equal(analysis.bass, 0);
  assert.equal(harness.contexts[0].analyser.frequencyReads, readsBefore);
  harness.setHidden(false);
  for (let i = 0; i < 10; i += 1) await tick(harness, 50);
  assert.ok(analysis.bass > 0.3, 'recovers when tab returns');
  harness.engine.dispose();
});

test('preview supersedes active analysis, releases its source on stop and never duplicates contexts', async () => {
  const harness = createEngineHarness();
  await playBuiltin(harness);
  const ctx = harness.contexts[0];
  for (let i = 0; i < 4; i += 1) await tick(harness, 50);
  assert.equal(ctx.sources.length, 1);

  const loadedFile = await harness.engine.loadFile(mp3());
  assert.equal(loadedFile.ok, true);
  await flush();
  harness.engine.setPlaying(true);
  harness.engine.sync(clockState());
  await flush();
  await flush();
  const sourceCountAfterSwitch = ctx.sources.length;
  assert.ok(sourceCountAfterSwitch >= 1);
  assert.ok(ctx.sources[0].disconnectCalls >= 1, 'old track source is disconnected');

  const preview = harness.engine.previewSegment(0, 5);
  assert.equal(preview.ok, true);
  await flush();
  await flush();
  assert.equal(harness.engine.snapshot().previewing, true);
  assert.equal(ctx.sources.length, sourceCountAfterSwitch + 1, 'preview gets one source');
  const previewSource = ctx.sources[ctx.sources.length - 1];
  const previewAudio = previewSource.audio;
  assert.equal(previewAudio, harness.audios[harness.audios.length - 1]);
  for (let i = 0; i < 6; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 8));
    harness.advance(50);
    harness.engine.sync(clockState());
  }
  const analysis = harness.engine.getAnalysis();
  assert.equal(analysis.playbackActive, true);
  assert.ok(analysis.bass > 0.2, 'preview drives the reactive analysis');

  harness.engine.stopPreview();
  assert.equal(previewSource.disconnectCalls >= 1, true, 'preview source disconnected');
  assert.equal(ctx.sources.length, sourceCountAfterSwitch + 1, 'no extra source created');
  assert.equal(harness.contexts.length, 1, 'single shared context');
  harness.engine.dispose();
});

test('track switches, removal and dispose clean up sources, reset analysis and close the context', async () => {
  const harness = createEngineHarness();
  await playBuiltin(harness, SOUNDTRACKS[0].id);
  const ctx = harness.contexts[0];
  for (let i = 0; i < 6; i += 1) await tick(harness, 50);
  assert.ok(harness.engine.getAnalysis().bass > 0.2);

  await playBuiltin(harness, SOUNDTRACKS[1].id);
  for (let i = 0; i < 6; i += 1) await tick(harness, 50);
  assert.equal(ctx.sources.length, 2, 'each track gets exactly one source');
  assert.ok(ctx.sources[0].disconnectCalls >= 1, 'previous track source released');
  assert.equal(harness.contexts.length, 1, 'no duplicate AudioContext on switch');
  assert.equal(ctx.sources[1].connected[0], ctx.analyser);

  harness.engine.removeTrack();
  assert.ok(ctx.sources[1].disconnectCalls >= 1, 'removed track source released');
  for (let i = 0; i < 120; i += 1) await tick(harness, 50);
  assert.equal(harness.engine.getAnalysis().settled, true);
  assert.equal(harness.engine.getAnalysis().bass, 0);
  assert.equal(harness.engine.snapshot().name, '');

  await playBuiltin(harness, SOUNDTRACKS[2].id);
  for (let i = 0; i < 6; i += 1) await tick(harness, 50);
  assert.equal(ctx.sources.length, 3);
  harness.engine.dispose();
  assert.equal(ctx.closeCalls, 1);
  assert.equal(ctx.state, 'closed');
  assert.equal(harness.engine.getAnalysis().available, true);
  assert.equal(harness.engine.getAnalysis().ready, false);
  assert.equal(harness.engine.getAnalysis().bass, 0);
  for (const source of ctx.sources) assert.ok(source.disconnectCalls >= 1);
  harness.engine.dispose();
  assert.equal(ctx.closeCalls, 1, 'repeated dispose is safe');
});

test('analysis degrades gracefully when Web Audio is missing, refuses sources or read throws', async () => {
  const none = createEngineHarness({ ContextClass: null });
  const analysisNone = none.engine.getAnalysis();
  assert.equal(analysisNone.available, false);
  await playBuiltin(none);
  for (let i = 0; i < 6; i += 1) await tick(none, 50);
  assert.equal(none.engine.snapshot().playing, true, 'playback is unaffected');
  assert.equal(analysisNone.available, false);
  assert.equal(analysisNone.bass, 0);
  assert.equal(analysisNone.settled, true);
  assert.equal(none.engine.setAnalysisQuality('low'), 'low');
  none.engine.dispose();

  const failSource = createEngineHarness({
    contextOptions: { failCreateSource: true },
  });
  await playBuiltin(failSource);
  await playBuiltin(failSource);
  for (let i = 0; i < 6; i += 1) await tick(failSource, 50);
  assert.equal(failSource.engine.snapshot().playing, true);
  assert.equal(failSource.engine.getAnalysis().bass, 0);
  assert.equal(failSource.contexts.length, 1);
  failSource.engine.dispose();

  const failAnalyser = createEngineHarness({
    contextOptions: { failCreateAnalyser: true },
  });
  await playBuiltin(failAnalyser);
  for (let i = 0; i < 4; i += 1) await tick(failAnalyser, 50);
  assert.equal(failAnalyser.engine.snapshot().playing, true);
  assert.equal(failAnalyser.engine.getAnalysis().available, false);
  assert.equal(failAnalyser.engine.getAnalysis().bass, 0);
  assert.equal(failAnalyser.contexts[0].closeCalls, 1, 'failed context is closed on dispose');
  failAnalyser.engine.dispose();

  const failReads = createEngineHarness({
    contextOptions: { failReads: true },
  });
  await playBuiltin(failReads);
  for (let i = 0; i < 8; i += 1) await tick(failReads, 50);
  assert.equal(failReads.engine.snapshot().playing, true);
  assert.equal(failReads.engine.getAnalysis().bass, 0);
  assert.equal(failReads.engine.getAnalysis().settled, true);
  failReads.engine.dispose();
});

/* -------------------------------------------------------------------------- */
/*  UI / scene wiring contracts                                               */
/* -------------------------------------------------------------------------- */

test('reactive controls live inside the expandable panel with accessible state and persistence', () => {
  const controls = read('js/ui/controls.js');
  const css = read('css/controls.css');
  const main = read('js/main.js');
  const scene = read('js/scene/cosmic-scene.js');
  const html = read('index.html');

  assert.match(html, /css\/controls\.css\?v=21/);
  assert.match(html, /js\/main\.js\?v=32/);
  assert.match(controls, /reactive-settings\.js\?v=3/);
  assert.match(controls, /loadReactiveSettings\(\)/);
  assert.match(controls, /saveReactiveSettings\(/);
  assert.match(controls, /data-reactive-toggle/);
  assert.match(controls, /data-reactive-preset=/);
  assert.match(controls, /data-reactive-intensity/);
  assert.match(controls, /data-reactive-note/);
  assert.match(controls, /data-reactive-unavailable/);
  assert.match(controls, /aria-pressed/);
  assert.match(controls, /aria-valuetext/);
  assert.match(controls, /getAudioReactiveSettings/);
  assert.match(controls, /setAudioReactiveSettings/);
  assert.match(controls, /onAudioReactiveChange/);
  assert.match(controls, /Normalize|normalizeReactiveSettings/);
  /* The reactive group is inserted inside the panel template, before Music. */
  const panelStart = controls.indexOf('data-reactive');
  const musicStart = controls.indexOf('class="cinema-music"');
  assert.ok(panelStart > 0 && musicStart > panelStart);

  assert.match(scene, /setAudioReactive/);
  assert.match(scene, /getQualityTier/);
  assert.match(scene, /applyReactiveProfile/);
  assert.match(scene, /reduceMotion/);
  assert.match(main, /setAnalysisQuality\(scene\.getQualityTier\(\)\)/);
  assert.match(main, /onAudioReactiveChange/);

  assert.match(css, /\.cinema-reactive\b/);
  assert.match(css, /\.cinema-reactive__toggle/);
  assert.match(css, /\.cinema-reactive__body/);
  assert.match(css, /\.cinema-reactive__note/);
  assert.match(css, /@media \(max-width: 680px\)/);
  assert.match(css, /min-height: 44px/);
});

test('scene layers accept optional reactive data and preserve the zero baseline', () => {
  const layers = {
    'js/scene/flower.js': [/function renderFlower\(time, pointerX, pointerY, reveal = 1, reactive = null(?:, buildMirror = true)?\)/, /reactive && reactive\.active/],
    'js/scene/particles.js': [/opacity = 1,\s*reactive = null,/, /reactive && reactive\.active/],
    'js/scene/aurora.js': [/function draw\(ctx, time, alpha, driftX = 0, driftY = 0, reactive = null\)/, /reactive && reactive\.active/],
    'js/scene/magical-lake.js': [/presence = 1,\s*reactive = null,/, /reactive && reactive\.active/],
    'js/scene/crystal-shards.js': [/function drawBack\(\s*ctx,\s*time,\s*pointerX = 0,\s*pointerY = 0,\s*_cursor = null,\s*reduceMotion = false,\s*reactive = null,/, /function drawFront\(\s*ctx,\s*time,\s*pointerX = 0,\s*pointerY = 0,\s*cursor = null,\s*reduceMotion = false,\s*reactive = null,/, /reactive && reactive\.active/],
    'js/scene/crystal-formation.js': [/reactive = null,\s*\) \{[\s\S]*shards\.drawFormationBack/, /reactive,\s*\}\);/],
    'js/scene/cosmic-scene.js': [/aurora\.drawSky\(ctx, skyIn, reactive\)/, /aurora\.draw\(ctx, t, auroraIn, dx, dy, reactive\)/, /particles\.draw\(ctx, ambient, dx, dy, cursor, particleAlpha, reactive\)/, /flower\.draw\(ctx, flowerTime, px, py, flowerReveal, flowerOpacity, reactive\)/, /formation\.drawFront\([\s\S]*reactive,/, /shards\.drawFront\(ctx, story, px, py, cursor, reduceMotion, reactive\)/],
  };
  for (const [file, patterns] of Object.entries(layers)) {
    const source = read(file);
    for (const pattern of patterns) {
      assert.match(source, pattern, `${file} should match ${pattern}`);
    }
  }
  const shards = read('js/scene/crystal-shards.js');
  assert.match(shards, /rSparkle/);
  assert.match(shards, /highPulse|rHigh/);
  const lake = read('js/scene/magical-lake.js');
  assert.match(lake, /rippleLift/);
  assert.match(lake, /glintTwinkleLift/);
  const flower = read('js/scene/flower.js');
  assert.match(flower, /rBass/);
  assert.match(flower, /rMid/);
  assert.match(flower, /rSparkle/);
});

test('Stage 7 modules remain dependency-free and cache-busted consistently', () => {
  const analysis = read('js/audio/audio-analysis.js');
  const settings = read('js/audio/reactive-settings.js');
  for (const source of [analysis, settings]) {
    assert.equal(/from\s+['"]/.test(source), false, 'no runtime imports');
    assert.equal(/https?:\/\//.test(source), false, 'no network URLs');
  }
  const engine = read('js/audio/music-engine.js');
  assert.match(engine, /audio-analysis\.js\?v=1/);
  assert.match(engine, /getAnalysis,\s*setAnalysisQuality/);
});
