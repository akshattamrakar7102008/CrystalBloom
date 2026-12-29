import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { SOUNDTRACKS } from '../js/audio/soundtracks.js';
import {
  ARRANGEMENTS,
  ARRANGEMENT_COPY,
  MIN_SEGMENT_LENGTH,
  fitWarning,
  resolveArrangement,
  validateSegment,
} from '../js/audio/playback-plan.js';
import {
  buildWaveform,
  mixChannels,
} from '../js/audio/waveform.js';
import {
  createMusicEngine,
  mapStoryToAudio,
} from '../js/audio/music-engine.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function close(actual, expected, message = 'values differ') {
  assert.ok(
    Math.abs(actual - expected) < 1e-6,
    `${message}: expected ${expected}, received ${actual}`,
  );
}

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
    this.seekable = undefined;
    this.playCalls = 0;
    this.pauseCalls = 0;
    this.loadCalls = 0;
    this.playError = null;
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    if (this.listeners.has(type)) this.listeners.get(type).delete(fn);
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
    this.seekable = undefined;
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
      this.seekable = {
        length: 1,
        start: () => 0,
        end: () => this.duration,
      };
      this.emit('loadedmetadata');
      if (this.preload === 'auto') {
        queueMicrotask(() => {
          if (this._src !== value) return;
          this.readyState = 4;
          this.emit('canplay');
        });
      }
    });
  }

  removeAttribute(name) {
    if (name === 'src') this._src = '';
  }

  load() {
    this.loadCalls += 1;
    if (!this._src) this.readyState = 0;
  }

  play() {
    this.playCalls += 1;
    if (this.playError) return Promise.reject(this.playError);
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

function createHarness(options = {}) {
  let nextId = 0;
  let created = 0;
  let revoked = 0;
  const resources = new Map();
  for (const track of SOUNDTRACKS) {
    resources.set(track.src, {
      duration: track.duration,
      error: false,
      readyDelay: 0,
    });
  }
  const audios = [];
  const documentRef = makeEventTarget();
  const windowRef = makeEventTarget();
  let hidden = false;
  Object.defineProperty(documentRef, 'hidden', {
    get: () => hidden,
  });

  const engine = createMusicEngine({
    metadataTimeoutMs:
      options.metadataTimeoutMs !== undefined ? options.metadataTimeoutMs : 0,
    readyTimeoutMs: options.readyTimeoutMs ?? 0,
    fadeOutMs: options.fadeOutMs ?? 12,
    fadeInMs: options.fadeInMs ?? 12,
    previewFadeInMs: options.previewFadeInMs ?? 5,
    previewFadeOutMs: options.previewFadeOutMs ?? 5,
    previewPollMs: options.previewPollMs ?? 5,
    driftTolerance: options.driftTolerance,
    documentRef,
    windowRef,
    getHidden: () => hidden,
    createObjectURL(file) {
      created += 1;
      const url = `blob:test/${++nextId}`;
      resources.set(url, {
        duration: file.testDuration ?? 30,
        error: Boolean(file.testDecodeError),
      });
      return url;
    },
    revokeObjectURL(url) {
      revoked += 1;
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
    resources,
    documentRef,
    windowRef,
    setHidden(value) {
      hidden = Boolean(value);
    },
    stats: () => ({
      created,
      revoked,
      activeUrls: [...resources.keys()].filter((url) => url.startsWith('blob:')).length,
    }),
    lastAudio: () => audios[audios.length - 1],
  };
}

function mp3(overrides = {}) {
  return {
    name: 'theme.mp3',
    type: 'audio/mpeg',
    size: 20480,
    testDuration: 30,
    ...overrides,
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

async function loadCustom(engine, duration, state = clockState()) {
  engine.sync(state);
  const result = await engine.loadFile(mp3({ testDuration: duration }));
  assert.equal(result.ok, true);
  return result;
}

/* -------------------------------------------------------------------------- */
/*  Pure segment validation, plans and waveform helpers                       */
/* -------------------------------------------------------------------------- */

test('validates, normalises and rejects invalid or excessively short segments', () => {
  assert.equal(MIN_SEGMENT_LENGTH, 2);
  const valid = validateSegment(10, 30, 60);
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.segment, { start: 10, end: 30, length: 20 });

  assert.equal(validateSegment(0, 60, 60).ok, true);
  assert.equal(validateSegment(0, 1.5, 1.5).ok, true, 'whole very short track is allowed');
  assert.equal(validateSegment(0.1, 1.4, 1.5).ok, false);

  for (const [start, end, duration, message] of [
    [5, 5, 30, /start before/i],
    [10, 2, 30, /start before/i],
    [5, 6.5, 30, /at least 2/i],
    [-1, 10, 30, /inside the track/i],
    [10, 31, 30, /inside the track/i],
    [Number.NaN, 10, 30, /valid start/i],
    [0, 10, 0, /Load an MP3/i],
  ]) {
    const result = validateSegment(start, end, duration);
    assert.equal(result.ok, false, `${start}..${end}/${duration} must be rejected`);
    assert.match(result.message, message);
    assert.equal(result.segment, null);
  }
});

test('resolves all four arrangements and warns when Fit needs unsafe rates', () => {
  assert.deepEqual(ARRANGEMENTS, ['auto', 'fit', 'natural', 'continuous']);
  for (const mode of ARRANGEMENTS) {
    assert.ok(ARRANGEMENT_COPY[mode].label.length > 2);
    assert.ok(ARRANGEMENT_COPY[mode].description.length > 20);
  }

  const autoLong = resolveArrangement({ arrangement: 'auto', duration: 100, storySpeed: 1 });
  assert.equal(autoLong.mapping, 'fit');
  assert.deepEqual(autoLong.segment, { start: 0, end: 48, length: 48 });
  const autoShort = resolveArrangement({
    arrangement: 'auto',
    duration: 30,
    segment: { start: 5, end: 15, length: 10 },
    storySpeed: 1,
  });
  assert.equal(autoShort.mapping, 'natural');
  assert.deepEqual(autoShort.segment, { start: 0, end: 30, length: 30 }, 'Auto ignores custom segments');

  const fit = resolveArrangement({
    arrangement: 'fit',
    duration: 60,
    segment: { start: 10, end: 40, length: 30 },
    storySpeed: 1.5,
  });
  assert.equal(fit.mapping, 'fit');
  assert.equal(fit.feasible, true);
  assert.equal(fit.warning, '');
  close(fit.rate, 1.5 * 30 / 48);
  assert.equal(fit.rate >= 0.25 && fit.rate <= 4, true);

  const tooShort = resolveArrangement({
    arrangement: 'fit',
    duration: 60,
    segment: { start: 10, end: 16, length: 6 },
    storySpeed: 1,
  });
  assert.equal(tooShort.requestedMapping, 'fit');
  assert.equal(tooShort.mapping, 'natural', 'unsafe fit falls back to natural timing');
  assert.equal(tooShort.feasible, false);
  assert.match(tooShort.warning, /too short/i);
  close(tooShort.requestedRate, 6 / 48);
  assert.equal(tooShort.rate, 1);
  assert.match(fitWarning(1, 0, 6), /safe range 0.25×–4×/);

  const shortAtDoubleSpeed = resolveArrangement({
    arrangement: 'fit',
    duration: 60,
    segment: { start: 10, end: 16, length: 6 },
    storySpeed: 2,
  });
  assert.equal(shortAtDoubleSpeed.feasible, true);
  assert.equal(shortAtDoubleSpeed.mapping, 'fit');
  close(shortAtDoubleSpeed.rate, 0.25);

  const tooLong = resolveArrangement({
    arrangement: 'fit',
    duration: 300,
    segment: { start: 10, end: 250, length: 240 },
    storySpeed: 1,
  });
  assert.equal(tooLong.feasible, false);
  assert.equal(tooLong.mapping, 'natural');
  assert.match(tooLong.warning, /too long/i);

  const natural = resolveArrangement({
    arrangement: 'natural',
    duration: 60,
    segment: { start: 5, end: 65, length: 60 },
    storySpeed: 0.5,
  });
  assert.equal(natural.mapping, 'natural');
  assert.equal(natural.rate, 0.5);

  const continuous = resolveArrangement({
    arrangement: 'continuous',
    duration: 60,
    segment: { start: 5, end: 15, length: 10 },
    storySpeed: 2,
  });
  assert.equal(continuous.arrangement, 'continuous');
  assert.equal(continuous.mapping, 'continuous');
  assert.deepEqual(continuous.segment, { start: 0, end: 60, length: 60 });
});

test('builds a compact normalised waveform from mono and stereo audio data', () => {
  const mono = new Float32Array(1000);
  for (let i = 0; i < mono.length; i += 1) mono[i] = Math.sin((i / 1000) * Math.PI * 8);
  const bins = buildWaveform(mono, 40);
  assert.equal(bins.length, 40);
  assert.ok(Math.max(...bins) <= 1 && Math.min(...bins) >= 0);
  assert.ok(Math.max(...bins) > 0.8);
  assert.equal(bins.some((value) => value > 0), true);

  const silence = buildWaveform(new Float32Array(100), 10);
  assert.deepEqual(silence, new Array(10).fill(0));
  assert.deepEqual(buildWaveform([], 10), []);
  assert.deepEqual(buildWaveform(null, 10), []);
  assert.deepEqual(buildWaveform(mono, 0), []);

  const left = new Float32Array([0.8, 0.2, -0.4, -1]);
  const right = new Float32Array([0.4, 0.6, -0.4, 0]);
  const mixed = mixChannels({
    numberOfChannels: 2,
    length: 4,
    getChannelData: (channel) => (channel === 0 ? left : right),
  });
  assert.equal(mixed.length, 4);
  close(mixed[0], 0.6);
  close(mixed[1], 0.4);
  close(mixed[2], -0.4);
  close(mixed[3], -0.5);
  assert.equal(mixChannels(null).length, 0);
});

/* -------------------------------------------------------------------------- */
/*  Segment editing and arrangement engine behaviour                          */
/* -------------------------------------------------------------------------- */

test('applies, resets and rejects segments without breaking Auto playback', async (t) => {
  const h = createHarness();
  t.after(() => h.engine.dispose());
  await loadCustom(h.engine, 60);
  const audio = h.lastAudio();
  h.engine.setPlaying(true);
  h.engine.sync(clockState({ storyTime: 12 }));

  assert.equal(h.engine.setSegment(5, 5).ok, false);
  assert.equal(h.engine.setSegment(5, 6.5).ok, false);
  assert.equal(h.engine.setSegment(-1, 10).ok, false);
  assert.equal(h.engine.setSegment(10, 61).ok, false);
  assert.equal(h.engine.snapshot().segment.start, 0);

  const before = audio.currentTime;
  const applied = h.engine.setSegment(10, 25);
  assert.equal(applied.ok, true);
  assert.deepEqual(applied.segment, { start: 10, end: 25, length: 15 });
  assert.equal(h.engine.snapshot().segment.start, 10);
  assert.equal(h.engine.snapshot().segmentIgnored, true, 'Auto ignores the selection');
  close(audio.currentTime, before, 'Auto playback position is unchanged by a saved segment');
  close(audio.currentTime, mapStoryToAudio(12, 60));
  assert.equal(audio.loop, true);

  // Switching to Fit uses the saved segment; Reset restores the full track.
  h.engine.setArrangement('fit');
  h.engine.sync(clockState({ storyTime: 24 }));
  const snap = h.engine.snapshot();
  assert.equal(snap.effectiveMapping, 'fit');
  close(audio.currentTime, 10 + 24 / 48 * 15);
  close(snap.playbackRate, 15 / 48);
  close(audio.playbackRate, 15 / 48);
  assert.equal(audio.loop, false);

  const reset = h.engine.resetSegment();
  assert.equal(reset.ok, true);
  assert.deepEqual(h.engine.snapshot().segment, { start: 0, end: 60, length: 60 });

  // Built-ins remain compatible and refuse segment trimming.
  const builtin = createHarness();
  t.after(() => builtin.engine.dispose());
  await builtin.engine.loadBuiltin('crystal-dreams');
  const refused = builtin.engine.setSegment(0, 20);
  assert.equal(refused.ok, false);
  assert.match(refused.message, /uploaded MP3s/i);
  assert.deepEqual(builtin.engine.snapshot().segment, { start: 0, end: 48, length: 48 });
});

test('Cinematic Fit spans 48 s at the mapped rate and fades across its seam', async (t) => {
  const h = createHarness({ fadeOutMs: 12, fadeInMs: 12 });
  t.after(() => h.engine.dispose());
  await loadCustom(h.engine, 60);
  h.engine.setArrangement('fit');
  assert.equal(h.engine.setSegment(10, 40).ok, true);
  h.engine.setPlaying(true);
  const audio = h.lastAudio();

  for (const [storyTime, speed, position, rate] of [
    [0, 1, 10, 30 / 48],
    [24, 1, 25, 30 / 48],
    [36, 1.5, 32.5, 1.5 * 30 / 48],
    [47.5, 1, 10 + 47.5 / 48 * 30, 30 / 48],
  ]) {
    h.engine.sync(clockState({ storyTime, speed }));
    close(audio.currentTime, position, `position at ${storyTime}`);
    close(audio.playbackRate, rate, `rate at ${storyTime}`);
    assert.equal(audio.loop, false, 'segment looping is engine-controlled');
  }

  // Near the visual seam, the old tail is eased to zero before wrapping.
  h.engine.sync(clockState({ storyTime: 47.9, cycleIndex: 0 }));
  h.engine.sync(clockState({ storyTime: 47.99, cycleIndex: 0 }));
  await delay(18);
  assert.ok(audio.volume < 0.05, 'tail faded down before the 48 s boundary');

  h.engine.sync(clockState({ storyTime: 0.01, cycleIndex: 1 }));
  close(audio.currentTime, 10 + 0.01 / 48 * 30);
  assert.equal(audio.loop, false);
  close(audio.volume, 0, 'new pass starts at zero gain');
  await delay(25);
  close(audio.volume, 0.7 * 1, 1e-3);
  assert.equal(h.engine.snapshot().playing, true);
});

test('Cinematic Fit warns and falls back safely for short and long segments', async (t) => {
  const h = createHarness();
  t.after(() => h.engine.dispose());
  await loadCustom(h.engine, 300);
  h.engine.setArrangement('fit');
  assert.equal(h.engine.setSegment(10, 16).ok, true, '6 s segment');
  h.engine.setPlaying(true);
  h.engine.sync(clockState({ storyTime: 5, speed: 1 }));
  let snap = h.engine.snapshot();
  assert.equal(snap.planFeasible, false);
  assert.equal(snap.effectiveMapping, 'natural');
  assert.equal(snap.requestedMapping, 'fit');
  assert.match(snap.planWarning, /too short/i);
  close(h.lastAudio().currentTime, 15, 'falls back to original-tempo position');
  close(h.lastAudio().playbackRate, 1);
  assert.ok(h.lastAudio().playbackRate >= 0.25 && h.lastAudio().playbackRate <= 4);

  // Faster story speed brings the same short selection inside the safe range.
  h.engine.sync(clockState({ storyTime: 24, speed: 2 }));
  snap = h.engine.snapshot();
  assert.equal(snap.planFeasible, true);
  assert.equal(snap.effectiveMapping, 'fit');
  assert.equal(snap.planWarning, '');
  close(h.lastAudio().currentTime, 10 + 24 / 48 * 6);
  close(h.lastAudio().playbackRate, 0.25);

  // Portions longer than 192 s need > 4x and fall back with a warning.
  const long = createHarness();
  t.after(() => long.engine.dispose());
  await loadCustom(long.engine, 300);
  long.engine.setArrangement('fit');
  assert.equal(long.engine.setSegment(10, 250).ok, true, '240 s segment');
  long.engine.setPlaying(true);
  long.engine.sync(clockState({ storyTime: 20, speed: 1 }));
  const longSnap = long.engine.snapshot();
  assert.equal(longSnap.planFeasible, false);
  assert.match(longSnap.planWarning, /too long/i);
  close(long.lastAudio().playbackRate, 1);
  close(long.lastAudio().currentTime, 30, 'natural fallback starts at segment offset');
  assert.ok(long.lastAudio().playbackRate <= 4);
});

test('Cinematic Natural loops short segments and handles segments longer than 48 s', async (t) => {
  const h = createHarness({ fadeOutMs: 12, fadeInMs: 12 });
  t.after(() => h.engine.dispose());
  await loadCustom(h.engine, 80);
  h.engine.setArrangement('natural');
  assert.equal(h.engine.setSegment(10, 20).ok, true);
  h.engine.setPlaying(true);
  const audio = h.lastAudio();

  h.engine.sync(clockState({ storyTime: 0 }));
  close(audio.currentTime, 10);
  h.engine.sync(clockState({ storyTime: 2 }));
  close(audio.currentTime, 12);
  h.engine.sync(clockState({ storyTime: 9.9 }));
  close(audio.currentTime, 19.9);
  close(audio.playbackRate, 1);
  assert.equal(audio.loop, false);

  // Short segment seam inside the 48 s cycle fades out then back in at start.
  h.engine.sync(clockState({ storyTime: 9.98 }));
  await delay(18);
  assert.ok(audio.volume < 0.05, 'short segment tail faded');
  h.engine.sync(clockState({ storyTime: 10.01 }));
  close(audio.currentTime, 10.01);
  close(audio.volume, 0);
  await delay(25);
  close(audio.volume, 0.7, 1e-3);
  h.engine.sync(clockState({ storyTime: 25 }));
  close(audio.currentTime, 15);

  // Segment longer than 48 s plays through the story and restarts at the
  // visual loop boundary, never seeking at its un-reached natural end.
  const long = createHarness({ fadeOutMs: 12, fadeInMs: 12 });
  t.after(() => long.engine.dispose());
  await loadCustom(long.engine, 80);
  long.engine.setArrangement('natural');
  assert.equal(long.engine.setSegment(5, 70).ok, true);
  long.engine.setPlaying(true);
  const longAudio = long.lastAudio();
  long.engine.sync(clockState({ storyTime: 20 }));
  close(longAudio.currentTime, 25);
  long.engine.sync(clockState({ storyTime: 47.95 }));
  close(longAudio.currentTime, 52.95);
  long.engine.sync(clockState({ storyTime: 0.02, cycleIndex: 1 }));
  close(longAudio.currentTime, 5.02, 'long segment restarts at visual loop boundary');
  close(longAudio.volume, 0, 'boundary handoff begins at zero gain');
  await delay(25);
  close(longAudio.volume, 0.7, 1e-3);
});

test('Continuous plays the whole track uninterrupted across visual loops and events', async (t) => {
  const h = createHarness();
  t.after(() => h.engine.dispose());
  const arrangement = h.engine.setArrangement('continuous');
  assert.equal(arrangement.ok, true);
  await loadCustom(h.engine, 25);
  const audio = h.lastAudio();
  h.engine.setPlaying(true);
  await flush();

  h.engine.sync(clockState({ storyTime: 12 }));
  assert.equal(audio.paused, false);
  assert.equal(audio.loop, true);
  assert.equal(audio.playbackRate, 1);
  close(audio.currentTime, 0, 'Continuous starts the whole track from the beginning');

  audio.currentTime = 7.3;
  h.engine.sync(clockState({ storyTime: 47.9, cycleIndex: 0 }));
  close(audio.currentTime, 7.3);
  h.engine.sync(clockState({ storyTime: 0.1, cycleIndex: 1 }));
  close(audio.currentTime, 7.3, 'visual loop boundary does not seek');
  h.engine.sync(clockState({ storyTime: 0.1, cycleIndex: 3, speed: 2 }));
  close(audio.currentTime, 7.3);
  assert.equal(audio.playbackRate, 1, 'story speed does not change continuous rate');
  h.engine.sync(clockState({ storyTime: 2, cycleIndex: 3, speed: 0.5 }), {
    reduceMotion: false,
  });
  close(audio.currentTime, 7.3, 'scene seek does not move continuous audio');

  // Ignore the applied segment entirely in Continuous mode.
  assert.equal(h.engine.setSegment(5, 15).ok, true);
  h.engine.sync(clockState({ storyTime: 30, cycleIndex: 3, speed: 2 }));
  close(audio.currentTime, 7.3);
  assert.equal(h.engine.snapshot().expectedTime, null);
  assert.equal(h.engine.snapshot().segmentIgnored, true);

  // Story pause leaves Continuous music running; music pause/resume keeps place.
  h.engine.sync(clockState({ storyTime: 30, cycleIndex: 3, paused: true }));
  assert.equal(audio.paused, false);
  h.engine.setPlaying(false);
  assert.equal(audio.paused, true);
  close(audio.currentTime, 7.3);
  h.engine.setPlaying(true);
  await flush();
  assert.equal(audio.paused, false);
  close(audio.currentTime, 7.3);

  // Hidden tab pauses without resetting; returning resumes the same position.
  h.setHidden(true);
  h.documentRef.dispatch('visibilitychange');
  assert.equal(audio.paused, true);
  close(audio.currentTime, 7.3);
  h.setHidden(false);
  h.engine.sync(clockState({ storyTime: 30, cycleIndex: 3 }));
  assert.equal(audio.paused, false);
  close(audio.currentTime, 7.3);
});

test('pause, resume, seek, scene shortcuts and speed stay reliable in Fit and Natural', async (t) => {
  const h = createHarness();
  t.after(() => h.engine.dispose());
  await loadCustom(h.engine, 60);
  h.engine.setArrangement('natural');
  assert.equal(h.engine.setSegment(10, 40).ok, true);
  h.engine.setPlaying(true);
  const audio = h.lastAudio();

  h.engine.sync(clockState({ storyTime: 15 }));
  close(audio.currentTime, 25);
  h.engine.sync(clockState({ storyTime: 15, paused: true }));
  assert.equal(audio.paused, true);
  close(audio.currentTime, 25);
  h.engine.sync(clockState({ storyTime: 15, paused: false }));
  await flush();
  assert.equal(audio.paused, false);
  close(audio.currentTime, 25);

  // Scene shortcut seek.
  h.engine.sync(clockState({ storyTime: 32.45 }));
  close(audio.currentTime, 10 + 32.45 % 30);
  // Speed change.
  h.engine.sync(clockState({ storyTime: 32.45, speed: 2 }));
  assert.equal(audio.playbackRate, 2);
  close(h.engine.snapshot().playbackRate, 2);

  // Reduced motion pauses and resumes without losing the mapped position.
  h.engine.sync(clockState({ storyTime: 32.45, speed: 1 }), { reduceMotion: true });
  assert.equal(audio.paused, true);
  h.engine.sync(clockState({ storyTime: 32.45, speed: 1 }), { reduceMotion: false });
  await flush();
  assert.equal(audio.paused, false);

  // Fit uses the same clock controls with a non-unit mapped rate.
  h.engine.setArrangement('fit');
  h.engine.sync(clockState({ storyTime: 24, speed: 1.5 }));
  close(audio.currentTime, 25);
  close(audio.playbackRate, 1.5 * 30 / 48);
  h.engine.sync(clockState({ storyTime: 24, speed: 1.5, paused: true }));
  assert.equal(audio.paused, true);
  h.engine.sync(clockState({ storyTime: 24, speed: 1.5, paused: false }));
  await flush();
  assert.equal(audio.paused, false);
});

test('preview plays a draft segment, stops cleanly, and rapidly supersedes sources', async (t) => {
  const h = createHarness({ fadeOutMs: 12, fadeInMs: 12 });
  t.after(() => h.engine.dispose());
  const active = await loadCustom(h.engine, 30);
  h.engine.setArrangement('fit');
  assert.equal(active.ok, true);
  h.engine.setPlaying(true);
  h.engine.sync(clockState({ storyTime: 5 }));
  await delay(20);
  const mainAudio = h.audios[0];
  assert.equal(mainAudio.paused, false);

  // Invalid segments never create or start a preview element.
  const countBefore = h.audios.length;
  const invalid = h.engine.previewSegment(5, 5);
  assert.equal(invalid.ok, false);
  assert.equal(h.audios.length, countBefore);
  assert.equal(h.engine.snapshot().previewing, false);

  const preview = h.engine.previewSegment(5, 12);
  assert.equal(preview.ok, true);
  assert.equal(h.engine.snapshot().previewing, true);
  const previewAudio = h.lastAudio();
  assert.notEqual(previewAudio, mainAudio);
  await delay(25);
  assert.equal(previewAudio.src, 'blob:test/1');
  assert.equal(previewAudio.playCalls, 1);
  assert.equal(previewAudio.loop, false);
  close(previewAudio.currentTime, 5);
  assert.equal(mainAudio.paused, true, 'active music fades out while previewing');
  assert.equal(h.engine.snapshot().status, 'ready');
  assert.equal(h.engine.snapshot().previewing, true);

  // Let the preview run to the end of the draft selection: it fades out,
  // detaches, and the active story-synced track resumes.
  previewAudio.currentTime = 11.995;
  h.engine.sync(clockState({ storyTime: 5.04 }));
  close(previewAudio.volume, 0, 'preview eases out at the selected end');
  previewAudio.currentTime = 12;
  h.engine.sync(clockState({ storyTime: 5.04 }));
  await delay(30);
  assert.equal(h.engine.snapshot().previewing, false);
  assert.equal(previewAudio.src, '', 'preview source released');
  assert.equal(previewAudio.paused, true);
  assert.equal(mainAudio.paused, false, 'active track resumes after preview');
  close(mainAudio.currentTime, 5.04 / 48 * 30, 0.31);

  // Rapid previews cancel older elements and leave only one live preview.
  const beforeRapid = h.audios.length;
  assert.equal(h.engine.previewSegment(2, 8).ok, true);
  const firstPreview = h.lastAudio();
  assert.equal(h.engine.previewSegment(10, 18).ok, true);
  const secondPreview = h.lastAudio();
  assert.equal(h.audios.length, beforeRapid + 2);
  assert.equal(firstPreview.src, '');
  assert.equal(firstPreview.paused, true);
  await delay(20);
  assert.equal(secondPreview.src, 'blob:test/1');
  assert.equal(secondPreview.playCalls, 1);

  // Public stop releases the preview and restores synced music.
  h.engine.stopPreview();
  assert.equal(h.engine.snapshot().previewing, false);
  assert.equal(secondPreview.src, '');
  await delay(25);
  assert.equal(mainAudio.paused, false);

  // Hidden tab and reduced motion both stop previews without stale sources.
  assert.equal(h.engine.previewSegment(2, 9).ok, true);
  const hiddenPreview = h.lastAudio();
  h.setHidden(true);
  h.documentRef.dispatch('visibilitychange');
  assert.equal(h.engine.snapshot().previewing, false);
  assert.equal(hiddenPreview.src, '');
  h.setHidden(false);
  h.engine.sync(clockState({ storyTime: 5.1 }));
  await delay(20);
  assert.equal(h.engine.previewSegment(3, 9).ok, true);
  const motionPreview = h.lastAudio();
  h.engine.sync(clockState({ storyTime: 5.2 }), { reduceMotion: true });
  assert.equal(h.engine.snapshot().previewing, false);
  assert.equal(motionPreview.src, '');

  // Replacing the track during preview releases the old preview and URL.
  h.engine.sync(clockState({ storyTime: 5.2 }), { reduceMotion: false });
  assert.equal(h.engine.previewSegment(2, 8).ok, true);
  const replacePreview = h.lastAudio();
  const next = await h.engine.loadFile(mp3({ name: 'next.mp3', testDuration: 20 }));
  assert.equal(next.ok, true);
  assert.equal(replacePreview.src, '');
  assert.equal(h.engine.snapshot().previewing, false);
  assert.equal(h.engine.snapshot().name, 'next.mp3');
  assert.equal(h.stats().activeUrls, 1);

  // Dispose tears down both active and preview sources.
  assert.equal(h.engine.previewSegment(1, 5).ok, true);
  const disposePreview = h.lastAudio();
  h.engine.dispose();
  assert.equal(disposePreview.src, '');
  assert.equal(h.engine.snapshot().previewing, false);
});

test('switching custom tracks and built-ins preserves segments and cleans stale sources', async (t) => {
  const h = createHarness();
  t.after(() => h.engine.dispose());
  await loadCustom(h.engine, 64);
  h.engine.setArrangement('fit');
  assert.equal(h.engine.setSegment(8, 40).ok, true);
  h.engine.setPlaying(true);
  h.engine.sync(clockState({ storyTime: 24 }));
  close(h.lastAudio().currentTime, 8 + 24 / 48 * 32);

  // Switch custom -> built-in: custom source parked with its segment and file.
  const toBuiltin = await h.engine.loadBuiltin('cosmic-awakening');
  assert.equal(toBuiltin.ok, true);
  assert.equal(h.engine.snapshot().sourceKind, 'builtin');
  assert.equal(h.engine.snapshot().hasStashedCustom, true);
  assert.equal(h.engine.snapshot().segmentEditable, false);
  assert.equal(h.engine.snapshot().effectiveMapping, 'fit');
  assert.equal(h.engine.snapshot().name, 'Cosmic Awakening');
  close(h.lastAudio().currentTime, 24);
  close(h.lastAudio().playbackRate, 1);

  // Built-in in Continuous mode ignores story seeks and loops whole.
  h.engine.setArrangement('continuous');
  h.lastAudio().currentTime = 11;
  h.engine.sync(clockState({ storyTime: 0.1, cycleIndex: 1 }));
  close(h.lastAudio().currentTime, 11);
  assert.equal(h.lastAudio().loop, true);

  // Restore custom: segment, file and Fit arrangement come back cleanly.
  const restored = await h.engine.restoreCustom();
  assert.equal(restored.ok, true);
  assert.equal(h.engine.snapshot().sourceKind, 'custom');
  assert.deepEqual(h.engine.snapshot().segment, { start: 8, end: 40, length: 32 });
  assert.equal(h.engine.getActiveFile().name, 'theme.mp3');
  assert.equal(h.engine.snapshot().arrangement, 'continuous');
  assert.equal(h.engine.snapshot().hasStashedCustom, false);
  assert.equal(h.stats().activeUrls, 1);

  // Rapid segment and arrangement changes settle on the latest state with
  // exactly one active source and no stale preview elements.
  assert.equal(h.engine.setArrangement('fit').ok, true);
  assert.equal(h.engine.setSegment(2, 20).ok, true);
  assert.equal(h.engine.setSegment(12, 52).ok, true);
  assert.equal(h.engine.setArrangement('natural').ok, true);
  h.engine.sync(clockState({ storyTime: 20, speed: 1.5 }));
  const finalSnap = h.engine.snapshot();
  assert.deepEqual(finalSnap.segment, { start: 12, end: 52, length: 40 });
  assert.equal(finalSnap.arrangement, 'natural');
  close(h.lastAudio().currentTime, 12 + 20);
  close(h.lastAudio().playbackRate, 1.5);
  const live = h.audios.filter((audio) => audio.src !== '' && audio.paused === false);
  assert.ok(live.length <= 1, 'at most one source is playing');
  assert.equal(h.stats().activeUrls, 1);
});

/* -------------------------------------------------------------------------- */
/*  UI source and responsive/accessibility contract                           */
/* -------------------------------------------------------------------------- */

test('Music panel includes accessible arrangement, waveform and segment controls down to 320 px', () => {
  const controls = readFileSync(path.join(ROOT, 'js', 'ui', 'controls.js'), 'utf8');
  const css = readFileSync(path.join(ROOT, 'css', 'controls.css'), 'utf8');

  for (const needle of [
    'for="cinema-music-arrangement"',
    'data-music-arrangement',
    'aria-describedby="cinema-arrangement-desc cinema-arrangement-warning"',
    'data-music-arrangement-warning',
    'role="status"',
    'aria-live="polite"',
    'data-music-segment',
    'role="group"',
    'aria-labelledby="cinema-segment-title"',
    'data-music-segment-readout',
    'data-music-waveform',
    'role="img"',
    'data-music-segment-start',
    'aria-label="Segment start time"',
    'data-music-segment-end',
    'aria-label="Segment end time"',
    'data-music-segment-preview',
    'data-music-segment-apply',
    'data-music-segment-reset',
    'aria-pressed',
    'validateSegment',
    'Waveform unavailable',
    'stopPreview',
  ]) {
    assert.ok(controls.includes(needle), `controls.js must include ${needle}`);
  }

  for (const needle of [
    '.cinema-music__arrangement',
    '.cinema-music__select:focus-visible',
    '.cinema-music__warning',
    '.cinema-music__segment',
    '.cinema-music__wave',
    '.cinema-music__segment-range',
    '.cinema-music__segment-actions',
    '@media (max-width: 360px)',
    '@media (max-width: 680px)',
    'grid-template-columns: 1fr',
    '.cinema-music__status[data-state="preview"]',
    'prefers-reduced-motion',
  ]) {
    assert.ok(css.includes(needle), `controls.css must include ${needle}`);
  }
});
