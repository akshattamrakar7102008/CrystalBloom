import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  SOUNDTRACKS,
  DEFAULT_SOUNDTRACK_ID,
  findSoundtrack,
} from '../js/audio/soundtracks.js';
import {
  ARRANGEMENTS,
  autoArrangement,
  expectedPosition,
  fitFeasibility,
  fitPosition,
  fitRate,
  naturalPosition,
  normalizeSegment,
  planRate,
  segmentDrift,
} from '../js/audio/playback-plan.js';
import {
  createMusicEngine,
  mapStoryToAudio,
} from '../js/audio/music-engine.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function close(actual, expected, message = 'values differ') {
  assert.ok(
    Math.abs(actual - expected) < 1e-9,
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
      if (resource.unseekable && !value.startsWith('blob:')) {
        this.seekable = { length: 1, start: () => 0, end: () => 0 };
      } else if (resource.unseekable || value.startsWith('blob:')) {
        this.seekable = { length: 1, start: () => 0, end: () => this.duration };
      }
      this.emit('loadedmetadata');
      if (this.preload === 'auto') {
        const delay = Number.isFinite(resource.readyDelay) ? resource.readyDelay : 0;
        const becomeReady = () => {
          if (this._src !== value) return;
          this.readyState = 4;
          this.emit('canplay');
        };
        if (delay > 0) setTimeout(becomeReady, delay);
        else queueMicrotask(becomeReady);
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
    hidden: false,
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
      duration: options.builtinDuration || track.duration,
      error: false,
      readyDelay: options.builtinReadyDelay,
      unseekable: Boolean(options.builtinUnseekable),
    });
  }
  if (options.builtinErrors) {
    for (const [src, error] of Object.entries(options.builtinErrors)) {
      if (resources.has(src)) resources.get(src).error = Boolean(error);
    }
  }
  const audios = [];
  const documentRef = makeEventTarget();
  const windowRef = makeEventTarget();
  let hidden = false;
  Object.defineProperty(documentRef, 'hidden', {
    get: () => hidden,
    set: (value) => {
      hidden = Boolean(value);
    },
  });

  const engine = createMusicEngine({
    initialVolume: options.initialVolume,
    driftTolerance: options.driftTolerance,
    metadataTimeoutMs:
      options.metadataTimeoutMs !== undefined ? options.metadataTimeoutMs : 0,
    readyTimeoutMs: options.readyTimeoutMs,
    fadeOutMs: options.fadeOutMs,
    fadeInMs: options.fadeInMs,
    fetchImpl: options.fetchImpl,
    documentRef,
    windowRef,
    getHidden: () => hidden,
    createObjectURL(file) {
      created += 1;
      const url = `blob:test/${++nextId}`;
      resources.set(url, {
        duration:
          file.testDuration !== undefined
            ? file.testDuration
            : options.fallbackBlobDuration || 48,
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
    setHidden: (value) => {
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
    name: 'track.mp3',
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

/* -------------------------------------------------------------------------- */
/*  Catalogue and bundled assets                                              */
/* -------------------------------------------------------------------------- */

test('bundled original soundtrack catalogue is complete and local', () => {
  assert.equal(SOUNDTRACKS.length, 3);
  assert.equal(DEFAULT_SOUNDTRACK_ID, SOUNDTRACKS[0].id);
  assert.deepEqual(
    SOUNDTRACKS.map((track) => track.id),
    ['cosmic-awakening', 'crystal-dreams', 'celestial-bloom'],
  );
  assert.deepEqual(
    SOUNDTRACKS.map((track) => track.title),
    ['Cosmic Awakening', 'Crystal Dreams', 'Celestial Bloom'],
  );

  const report = JSON.parse(
    readFileSync(path.join(ROOT, 'tools', 'soundtrack_report.json'), 'utf8'),
  );

  for (const track of SOUNDTRACKS) {
    assert.equal(Object.isFrozen(track), true);
    assert.equal(track.duration, 48);
    assert.ok(track.description.length > 10);
    assert.ok(track.mood.length > 3);
    assert.match(track.src, /^assets\/music\/[a-z0-9-]+\.mp3$/);
    assert.equal(/^[a-z]+:|^\/\//i.test(track.src), false, 'must be a local asset');

    const assetPath = path.join(ROOT, track.src);
    assert.equal(existsSync(assetPath), true, `${track.src} must be bundled`);
    const bytes = statSync(assetPath).size;
    assert.ok(bytes > 500 * 1024, `${track.src} should be a full 48 s render`);
    const head = readFileSync(assetPath).subarray(0, 3).toString('latin1');
    assert.equal(head, 'ID3', `${track.src} should carry ID3 metadata`);

    assert.equal(track.sections.length, 7);
    let previous = -1;
    for (const section of track.sections) {
      assert.ok(section.at > previous, 'sections must be ordered');
      assert.ok(section.at >= 0 && section.at < 48);
      assert.ok(section.name.length > 0);
      previous = section.at;
    }
    assert.equal(track.sections[0].at, 0);

    const entry = report.find((item) => item.id === track.id);
    assert.ok(entry, `report must include ${track.id}`);
    assert.equal(entry.file, path.basename(track.src));
    assert.equal(entry.seconds, 48);
    assert.equal(entry.samples, 2304000);
    assert.equal(entry.clipped_samples, 0);
    assert.ok(entry.seam_step_over_p995_local < 1, 'loop seam below normal steps');
    assert.ok(entry.peak_dbfs < 0, 'master leaves headroom');
    assert.ok(entry.true_peak_dbfs <= -1, 'true peak stays below -1 dBFS');
    assert.ok(entry.rms_dbfs < -10 && entry.rms_dbfs > -24, 'sane loudness');
    assert.ok(
      entry.lufs_integrated > -20 && entry.lufs_integrated < -14,
      'integrated loudness stays in a comfortable soundtrack range',
    );
    assert.ok(
      entry.low_band_below_full_db >= 12,
      'low band stays controlled beneath the full mix',
    );
    assert.ok(
      entry.sub_bass_below_full_db >= 20,
      'no prominent sub-bass pounding layer',
    );
    assert.ok(
      entry.low_band_pulse_db < 8,
      'low band does not pump or thump repeatedly',
    );
    assert.ok(
      Math.abs(entry.head_50ms_rms_dbfs - entry.tail_50ms_rms_dbfs) < 3,
      'loop seam is balanced in level',
    );
    assert.ok(
      entry.quiet_hf_rms_dbfs < -40,
      'quiet passages have no constant broadband noise floor',
    );
    assert.ok(
      entry.quiet_hf_flatness < 0.15,
      'quiet high band is tonal rather than radio-like static',
    );
    assert.equal(entry.bytes, bytes);
  }

  assert.equal(findSoundtrack('crystal-dreams').title, 'Crystal Dreams');
  assert.equal(findSoundtrack('missing'), null);
  assert.equal(findSoundtrack(null), null);
  assert.equal(findSoundtrack({}), null);
});

/* -------------------------------------------------------------------------- */
/*  Playback-plan foundations (Stage 4 contract for later stages)             */
/* -------------------------------------------------------------------------- */

test('defines the approved arrangements and Stage 3 Auto mapping', () => {
  assert.deepEqual(ARRANGEMENTS, ['auto', 'fit', 'natural', 'continuous']);

  // Longer than the loop: first 48 seconds fit to the story.
  const long = autoArrangement(100);
  assert.equal(long.mode, 'cinematic');
  assert.equal(long.mapping, 'fit');
  assert.deepEqual(long.segment, { start: 0, end: 48, length: 48 });

  // Exactly 48 seconds (built-ins): fit at natural speed.
  const builtin = autoArrangement(48);
  assert.equal(builtin.mode, 'cinematic');
  assert.equal(builtin.mapping, 'fit');
  assert.deepEqual(builtin.segment, { start: 0, end: 48, length: 48 });
  for (const t of [0, 9.6, 20.6, 27, 32.45, 38.8, 42, 47.9, 48]) {
    close(expectedPosition(builtin, t), mapStoryToAudio(t, 48));
  }
  for (const speed of [0.5, 1, 1.5, 2]) {
    close(planRate(builtin, speed), speed);
  }

  // Shorter than the loop: whole track loops naturally.
  const short = autoArrangement(30);
  assert.equal(short.mode, 'cinematic');
  assert.equal(short.mapping, 'natural');
  assert.deepEqual(short.segment, { start: 0, end: 30, length: 30 });
  for (const t of [0, 12, 30, 47.9, 48]) {
    close(expectedPosition(short, t), mapStoryToAudio(t, 30));
  }

  const empty = autoArrangement(0);
  assert.equal(empty.segment.length, 0);
  assert.equal(expectedPosition(empty, 10), 0);
});

test('fit and natural mappings plus drift checks follow the approved formulas', () => {
  // Fit: P(t) = S + (t / 48) * L, rate = storySpeed * L / 48.
  close(fitPosition(0, 10, 40), 10);
  close(fitPosition(24, 10, 40), 25);
  close(fitPosition(47.5, 10, 40), 10 + (47.5 / 48) * 30);
  close(fitPosition(48, 10, 40), 10, 'seam returns to segment start');
  close(fitPosition(-5, 10, 40), 10);
  close(fitPosition(99, 10, 40), 10);
  close(fitRate(1, 10, 40), 30 / 48);
  close(fitRate(2, 0, 48), 2);
  close(fitRate(Number.NaN, 0, 48), 1);

  const plan = {
    mode: 'cinematic',
    mapping: 'fit',
    segment: { start: 10, end: 40, length: 30 },
  };
  close(expectedPosition(plan, 24), 25);
  close(planRate(plan, 1.5), 1.5 * 30 / 48);
  assert.equal(expectedPosition({ mode: 'continuous' }, 20), null);
  close(planRate({ mode: 'continuous', segment: { start: 0, end: 10 } }, 0.5), 0.5);

  // Natural: P(t) = S + (t mod L), rate = storySpeed.
  close(naturalPosition(0, 5, 25), 5);
  close(naturalPosition(21, 5, 25), 6);
  close(naturalPosition(20, 5, 25), 5);
  close(naturalPosition(48, 5, 25), 13);
  close(naturalPosition(10, 5, 5), 5);
  const naturalPlan = {
    mode: 'cinematic',
    mapping: 'natural',
    segment: { start: 5, end: 25, length: 20 },
  };
  close(expectedPosition(naturalPlan, 21), 6);
  close(planRate(naturalPlan, 0.5), 0.5);

  // Circular drift over the segment length.
  close(segmentDrift(10.2, 10, 0, 20), 0.2, 'small drift');
  close(segmentDrift(0.1, 19.9, 0, 20), 0.2, 'wrapped drift');
  close(segmentDrift(19.9, 0.1, 0, 20), -0.2, 'wrapped drift other way');
  assert.equal(segmentDrift(Number.NaN, 4, 0, 20), 4);
  assert.equal(segmentDrift(4, 4, 0, 0), 0);
});

test('normalises segments and reports fit-rate feasibility', () => {
  assert.deepEqual(normalizeSegment(10, 30, 60), { start: 10, end: 30, length: 20 });
  assert.deepEqual(normalizeSegment(-5, 99, 60), { start: 0, end: 60, length: 60 });
  assert.deepEqual(normalizeSegment(30, 10, 60), { start: 30, end: 32, length: 2 });
  assert.deepEqual(normalizeSegment(59, 59, 60), { start: 58, end: 60, length: 2 });
  assert.deepEqual(normalizeSegment(5, 6, 60), { start: 5, end: 7, length: 2 });
  assert.deepEqual(normalizeSegment(5, 6, 1.5), { start: 0, end: 1.5, length: 1.5 });
  assert.deepEqual(normalizeSegment(0, 10, 0), { start: 0, end: 0, length: 0 });

  assert.equal(fitFeasibility(1, 0, 48).supported, true);
  assert.equal(fitFeasibility(4, 0, 48).supported, true);
  close(fitFeasibility(4, 0, 30).rate, 2.5);
  assert.equal(fitFeasibility(4, 0, 30).supported, true);
  assert.equal(fitFeasibility(0.5, 0, 12).supported, false);
  assert.equal(fitFeasibility(1, 0, 0).supported, false);
  assert.equal(fitFeasibility(1, 0, 48, { min: 0.5, max: 2 }).supported, true);
  assert.equal(fitFeasibility(1, 0, 48, { min: 0.25, max: 0.5 }).supported, false);
});

/* -------------------------------------------------------------------------- */
/*  Engine: built-in soundtracks                                              */
/* -------------------------------------------------------------------------- */

test('loads bundled built-ins from local assets without object URLs or autoplay', async () => {
  const h = createHarness();
  h.engine.sync(clockState({ storyTime: 12 }));

  const pending = h.engine.loadBuiltin('cosmic-awakening');
  assert.equal(h.engine.snapshot().loading, true);
  assert.equal(h.engine.snapshot().loadingName, 'Cosmic Awakening');
  const result = await pending;

  assert.equal(result.ok, true);
  assert.deepEqual(result.track, {
    id: 'cosmic-awakening',
    name: 'Cosmic Awakening',
    title: 'Cosmic Awakening',
    duration: 48,
    sourceKind: 'builtin',
  });
  const snap = h.engine.snapshot();
  assert.equal(snap.status, 'ready');
  assert.equal(snap.sourceKind, 'builtin');
  assert.equal(snap.trackId, 'cosmic-awakening');
  assert.equal(snap.title, 'Cosmic Awakening');
  assert.equal(snap.description, SOUNDTRACKS[0].description);
  assert.equal(snap.url, 'assets/music/cosmic-awakening.mp3');
  assert.equal(snap.duration, 48);
  assert.equal(snap.wanted, false);
  assert.equal(snap.playing, false);
  assert.equal(snap.audioTime, 12);
  assert.equal(snap.hasStashedCustom, false);
  assert.equal(h.lastAudio().loop, true);
  assert.equal(h.lastAudio().playCalls, 0, 'loading must never autoplay');
  assert.deepEqual(h.stats(), { created: 0, revoked: 0, activeUrls: 0 });
  assert.deepEqual(h.audios[0].playError, null);
});

test('built-ins stay synchronized to the 48-second story clock in Auto mode', async () => {
  const h = createHarness();
  await h.engine.loadBuiltin('crystal-dreams');
  const audio = h.lastAudio();
  h.engine.setPlaying(true);
  await flush();
  assert.equal(audio.playCalls, 0, 'paused story keeps audio paused');

  h.engine.sync(clockState({ storyTime: 0 }));
  await flush();
  assert.equal(audio.playCalls, 1);
  assert.equal(audio.paused, false);
  assert.equal(audio.currentTime, 0);
  assert.equal(audio.playbackRate, 1);

  // Landmarks map 1:1 to the 48-second story, including the climax sequence.
  for (const [storyTime, speed] of [
    [9.6, 1],
    [20.6, 1.5],
    [27, 0.5],
    [32.45, 2],
    [38.8, 1],
    [42, 1.5],
  ]) {
    h.engine.sync(clockState({ storyTime, speed }));
    close(audio.currentTime, storyTime);
    assert.equal(audio.playbackRate, speed);
    assert.equal(h.engine.snapshot().playbackRate, speed);
  }

  // Large drift is corrected, small drift is tolerated.
  h.engine.sync(clockState({ storyTime: 32.5, speed: 1 }));
  audio.currentTime = 32.6;
  h.engine.sync(clockState({ storyTime: 32.55, speed: 1 }));
  close(audio.currentTime, 32.6, 'small drift left alone');
  audio.currentTime = 34;
  h.engine.sync(clockState({ storyTime: 32.6, speed: 1 }));
  close(audio.currentTime, 32.6, 'large drift corrected');
  assert.equal(h.engine.snapshot().driftCorrections, 1);

  // Natural wrap back to the opening, plus seeks and pause/resume.
  h.engine.sync(clockState({ storyTime: 47.9, cycleIndex: 0 }));
  close(audio.currentTime, 47.9);
  h.engine.sync(clockState({ storyTime: 0.1, cycleIndex: 1 }));
  close(audio.currentTime, 0.1);
  h.engine.sync(clockState({ storyTime: 20.6, cycleIndex: 1 }));
  close(audio.currentTime, 20.6);
  h.engine.sync(clockState({ storyTime: 20.6, cycleIndex: 1, paused: true }));
  assert.equal(audio.paused, true);
  assert.equal(h.engine.snapshot().playing, false);
  h.engine.sync(clockState({ storyTime: 20.6, cycleIndex: 1, paused: false }));
  await flush();
  assert.equal(audio.paused, false);
  assert.equal(audio.playCalls, 2);
});

test('auto duration mismatch still follows the Stage 3 circular mapping', async () => {
  // Browsers may report 48 s with a few ms of frame padding; Auto keeps the
  // same modulo mapping Stage 3 used for any custom duration.
  const h = createHarness({ builtinDuration: 48.04 });
  await h.engine.loadBuiltin('celestial-bloom');
  const audio = h.lastAudio();
  h.engine.setPlaying(true);
  h.engine.sync(clockState({ storyTime: 47.99 }));
  close(audio.currentTime, 47.99);
  h.engine.sync(clockState({ storyTime: 0.02, cycleIndex: 1 }));
  close(audio.currentTime, 0.02);
  assert.equal(h.engine.snapshot().playing, true);
});

test('switching built-ins preserves the custom MP3 until restored or replaced', async () => {
  const h = createHarness();

  await h.engine.loadFile(mp3({ name: 'my-theme.mp3', testDuration: 70 }));
  assert.deepEqual(h.stats(), { created: 1, revoked: 0, activeUrls: 1 });
  const customAudio = h.audios[0];
  h.engine.setPlaying(true);
  h.engine.sync(clockState({ storyTime: 10 }));
  await flush();
  assert.equal(customAudio.paused, false);

  // Custom -> built-in: custom element detaches, URL stays alive in session.
  const toBuiltin = await h.engine.loadBuiltin('crystal-dreams');
  assert.equal(toBuiltin.ok, true);
  assert.equal(customAudio.paused, true);
  assert.equal(h.engine.snapshot().sourceKind, 'builtin');
  assert.equal(h.engine.snapshot().hasStashedCustom, true);
  assert.equal(h.engine.snapshot().stashedCustomName, 'my-theme.mp3');
  assert.deepEqual(h.stats(), { created: 1, revoked: 0, activeUrls: 1 });
  assert.equal(h.engine.snapshot().wanted, true, 'play intent carries over');
  assert.equal(h.engine.snapshot().playing, true, 'new built-in resumes in sync');
  close(h.lastAudio().currentTime, 10);

  // Built-in -> built-in: stash survives, no object URL churn.
  const second = await h.engine.loadBuiltin('celestial-bloom');
  assert.equal(second.ok, true);
  assert.equal(h.engine.snapshot().trackId, 'celestial-bloom');
  assert.equal(h.engine.snapshot().hasStashedCustom, true);
  assert.deepEqual(h.stats(), { created: 1, revoked: 0, activeUrls: 1 });
  assert.equal(h.engine.snapshot().playing, true);

  // Restore: adopts the stashed URL without creating or revoking anything.
  const restored = await h.engine.restoreCustom();
  assert.equal(restored.ok, true);
  assert.equal(restored.track.sourceKind, 'custom');
  assert.equal(restored.track.name, 'my-theme.mp3');
  assert.equal(restored.track.duration, 70);
  assert.equal(h.engine.snapshot().hasStashedCustom, false);
  assert.equal(h.engine.snapshot().url, 'blob:test/1');
  assert.deepEqual(h.stats(), { created: 1, revoked: 0, activeUrls: 1 });
  assert.equal(h.engine.snapshot().wanted, true);
  assert.equal(h.engine.snapshot().playing, true);

  // No stash available after restoring.
  const missing = await h.engine.restoreCustom();
  assert.equal(missing.ok, false);
  assert.match(missing.message, /No saved MP3/i);
  assert.equal(h.engine.snapshot().sourceKind, 'custom');

  // Custom -> built-in -> brand new custom: the old stash is revoked.
  await h.engine.loadBuiltin('cosmic-awakening');
  assert.equal(h.engine.snapshot().hasStashedCustom, true);
  await h.engine.loadFile(mp3({ name: 'second.mp3', testDuration: 25 }));
  assert.equal(h.engine.snapshot().sourceKind, 'custom');
  assert.equal(h.engine.snapshot().hasStashedCustom, false);
  assert.equal(h.engine.snapshot().name, 'second.mp3');
  assert.deepEqual(h.stats(), { created: 2, revoked: 1, activeUrls: 1 });

  // Removing a built-in also clears the session stash and revokes its URL.
  await h.engine.loadBuiltin('crystal-dreams');
  assert.equal(h.engine.snapshot().hasStashedCustom, true);
  assert.deepEqual(h.stats(), { created: 2, revoked: 1, activeUrls: 1 });
  h.engine.removeTrack();
  assert.equal(h.engine.snapshot().status, 'empty');
  assert.equal(h.engine.snapshot().hasStashedCustom, false);
  assert.equal(h.engine.snapshot().stashedCustomName, '');
  assert.deepEqual(h.stats(), { created: 2, revoked: 2, activeUrls: 0 });
});

test('falls back to a seekable blob when built-in assets cannot seek', async () => {
  let fetchCalls = 0;
  const fetchedUrls = [];
  const h = createHarness({
    builtinUnseekable: true,
    metadataTimeoutMs: 500,
    fetchImpl: async (url) => {
      fetchCalls += 1;
      fetchedUrls.push(url);
      return {
        ok: true,
        async blob() {
          return { size: 1024, testDuration: 48 };
        },
      };
    },
  });
  h.engine.sync(clockState({ storyTime: 12 }));
  const result = await h.engine.loadBuiltin('cosmic-awakening');
  assert.equal(result.ok, true);
  assert.equal(fetchCalls, 1);
  assert.deepEqual(fetchedUrls, ['assets/music/cosmic-awakening.mp3']);
  assert.equal(h.lastAudio().src, 'blob:test/1');
  close(h.lastAudio().currentTime, 12);
  const snap = h.engine.snapshot();
  assert.equal(snap.url, 'assets/music/cosmic-awakening.mp3');
  assert.equal(snap.trackId, 'cosmic-awakening');
  assert.deepEqual(h.stats(), { created: 1, revoked: 0, activeUrls: 1 });

  h.engine.setPlaying(true);
  await flush();
  assert.equal(h.lastAudio().paused, false);
  const second = await h.engine.loadBuiltin('crystal-dreams');
  assert.equal(second.ok, true);
  assert.equal(h.lastAudio().src, 'blob:test/2');
  assert.equal(h.audios[0].src, '');
  assert.equal(h.audios[0].paused, true);
  assert.deepEqual(h.stats(), { created: 2, revoked: 1, activeUrls: 1 });
  assert.equal(h.engine.snapshot().playing, true);

  h.engine.removeTrack();
  assert.equal(h.lastAudio().paused, true);
  assert.equal(h.lastAudio().src, '');
  assert.deepEqual(h.stats(), { created: 2, revoked: 2, activeUrls: 0 });
});

test('aborts an in-flight built-in fallback download when superseded', async () => {
  const resolvers = [];
  const h = createHarness({
    builtinUnseekable: true,
    metadataTimeoutMs: 1000,
    fetchImpl: (url, init) =>
      new Promise((resolve, reject) => {
        const abort = () =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        if (init && init.signal) {
          if (init.signal.aborted) {
            abort();
            return;
          }
          init.signal.addEventListener('abort', abort, { once: true });
        }
        resolvers.push({
          url,
          resolve: () =>
            resolve({
              ok: true,
              blob: async () => ({ size: 64, testDuration: 48 }),
            }),
        });
      }),
  });
  const pending = h.engine.loadBuiltin('cosmic-awakening');
  for (let i = 0; i < 20 && resolvers.length < 1; i += 1) await flush();
  assert.equal(resolvers.length, 1);

  const replacement = h.engine.loadBuiltin('crystal-dreams');
  const first = await pending;
  assert.equal(first.ok, false);
  assert.equal(first.superseded, true);
  for (let i = 0; i < 20 && resolvers.length < 2; i += 1) await flush();
  assert.equal(resolvers.length, 2);
  resolvers[1].resolve();
  const second = await replacement;
  assert.equal(second.ok, true);
  assert.equal(h.engine.snapshot().trackId, 'crystal-dreams');
  assert.deepEqual(h.stats(), { created: 1, revoked: 0, activeUrls: 1 });
});

test('prebuffers incoming built-ins and fades old/new gains during a switch', async () => {
  const h = createHarness({
    initialVolume: 0.8,
    builtinReadyDelay: 30,
    readyTimeoutMs: 1000,
    fadeOutMs: 120,
    fadeInMs: 120,
  });
  await h.engine.loadBuiltin('cosmic-awakening');
  const first = h.lastAudio();
  h.engine.setPlaying(true);
  h.engine.sync(clockState({ storyTime: 5 }));
  await flush();
  assert.equal(first.paused, false);
  assert.equal(first.volume, 0.8);

  const pending = h.engine.loadBuiltin('crystal-dreams');
  assert.equal(h.engine.snapshot().loading, true);
  const second = h.lastAudio();
  assert.notEqual(second, first);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(h.engine.snapshot().trackId, 'cosmic-awakening');
  assert.equal(first.paused, false, 'old track keeps playing while the new one prebuffers');
  assert.equal(second.src, 'assets/music/crystal-dreams.mp3');

  // Mid fade-out: the old element is still playing, but its gain is ramping.
  await new Promise((resolve) => setTimeout(resolve, 45));
  assert.equal(first.paused, false);
  assert.ok(first.volume > 0 && first.volume < 0.8, 'old track fades rather than cutting');

  const adopted = await pending;
  assert.equal(adopted.ok, true);
  assert.ok(second.readyState >= 3, 'incoming element is buffered before adoption');
  assert.equal(first.paused, true);
  assert.equal(first.src, '');
  assert.equal(h.engine.snapshot().trackId, 'crystal-dreams');
  assert.equal(h.engine.snapshot().playing, true);
  assert.ok(second.volume < 0.8, 'new track starts its fade-in from low gain');

  await new Promise((resolve) => setTimeout(resolve, 170));
  assert.ok(second.volume > 0.79, 'fade-in reaches the requested volume');
});

test('rapid built-in switching settles on the latest track with one clean source', async () => {
  const h = createHarness({ fadeOutMs: 50, fadeInMs: 40 });
  await h.engine.loadBuiltin('cosmic-awakening');
  h.engine.setPlaying(true);
  h.engine.sync(clockState({ storyTime: 8 }));
  await flush();
  const initial = h.lastAudio();
  assert.equal(initial.paused, false);

  const p1 = h.engine.loadBuiltin('crystal-dreams');
  const p2 = h.engine.loadBuiltin('celestial-bloom');
  const p3 = h.engine.loadBuiltin('cosmic-awakening');
  const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
  assert.equal(r1.ok, false);
  assert.equal(r1.superseded, true);
  assert.equal(r2.ok, false);
  assert.equal(r2.superseded, true);
  assert.equal(r3.ok, true);

  const snap = h.engine.snapshot();
  assert.equal(snap.trackId, 'cosmic-awakening');
  assert.equal(snap.loading, false);
  assert.equal(snap.playing, true);
  const live = h.audios.filter((audio) => audio.src && !audio.paused);
  assert.equal(live.length, 1, 'only one source may be audible at once');
  assert.equal(live[0], h.lastAudio());
  for (const audio of h.audios) {
    if (audio === live[0]) continue;
    assert.equal(audio.paused, true);
    assert.equal(audio.src, '');
    assert.equal(audio.listeners.get('error').size, 0);
  }
});

test('switching during an in-flight fade cancels cleanly and adopts the newer choice', async () => {
  const h = createHarness({ fadeOutMs: 100, fadeInMs: 50 });
  await h.engine.loadBuiltin('cosmic-awakening');
  h.engine.setPlaying(true);
  h.engine.sync(clockState({ storyTime: 6 }));
  await flush();

  const firstSwitch = h.engine.loadBuiltin('crystal-dreams');
  await new Promise((resolve) => setTimeout(resolve, 25));
  const secondSwitch = h.engine.loadBuiltin('celestial-bloom');
  const [r1, r2] = await Promise.all([firstSwitch, secondSwitch]);
  assert.equal(r1.ok, false);
  assert.equal(r1.superseded, true);
  assert.equal(r2.ok, true);
  assert.equal(h.engine.snapshot().trackId, 'celestial-bloom');
  assert.equal(h.engine.snapshot().playing, true);
  assert.equal(h.engine.snapshot().loading, false);

  const live = h.audios.filter((audio) => audio.src && !audio.paused);
  assert.equal(live.length, 1);
  assert.equal(live[0], h.lastAudio());
  for (const audio of h.audios) {
    if (audio === live[0]) continue;
    assert.equal(audio.paused, true);
    assert.equal(audio.src, '');
  }
});

test('switches respect story pause, seek and speed changes without stale playback', async () => {
  const h = createHarness({
    initialVolume: 0.6,
    fadeOutMs: 60,
    fadeInMs: 100,
  });
  await h.engine.loadBuiltin('crystal-dreams');
  h.engine.setPlaying(true);
  h.engine.sync(clockState({ storyTime: 10 }));
  await flush();
  const first = h.lastAudio();
  assert.equal(first.paused, false);

  const pending = h.engine.loadBuiltin('celestial-bloom');
  h.engine.sync(clockState({ storyTime: 20.5, paused: true, speed: 1.5 }));
  const result = await pending;
  assert.equal(result.ok, true);
  const second = h.lastAudio();
  close(second.currentTime, 20.5);
  assert.equal(second.playbackRate, 1.5);
  assert.equal(second.volume, 0.6, 'paused adoption needs no fade-in ramp');
  assert.equal(first.paused, true);
  assert.equal(first.src, '');
  const pausedSnap = h.engine.snapshot();
  assert.equal(pausedSnap.trackId, 'celestial-bloom');
  assert.equal(pausedSnap.wanted, true);
  assert.equal(pausedSnap.playing, false);

  h.engine.sync(clockState({ storyTime: 32.45, paused: false, speed: 2 }));
  await flush();
  close(second.currentTime, 32.45);
  assert.equal(second.playbackRate, 2);
  assert.equal(second.paused, false);
  assert.equal(h.engine.snapshot().playing, true);
  assert.equal(h.engine.snapshot().playbackRate, 2);
});

test('repeated built-in switches stay in sync and release every old source', async () => {
  const h = createHarness({ fadeOutMs: 25, fadeInMs: 30 });
  await h.engine.loadBuiltin('cosmic-awakening');
  h.engine.setPlaying(true);
  const ids = [
    'crystal-dreams',
    'celestial-bloom',
    'cosmic-awakening',
    'celestial-bloom',
    'crystal-dreams',
    'cosmic-awakening',
  ];
  const times = [4, 9.6, 20.6, 27, 32.45, 38.8];
  const speeds = [0.5, 1, 1.5, 2, 1.5, 0.5];
  for (let i = 0; i < ids.length; i += 1) {
    const state = clockState({ storyTime: times[i], speed: speeds[i] });
    h.engine.sync(state);
    const result = await h.engine.loadBuiltin(ids[i]);
    assert.equal(result.ok, true);
    const snap = h.engine.snapshot();
    assert.equal(snap.trackId, ids[i]);
    assert.equal(snap.playing, true);
    assert.equal(snap.playbackRate, speeds[i]);
    close(snap.audioTime, times[i]);
    const live = h.audios.filter((audio) => audio.src && !audio.paused);
    assert.equal(live.length, 1);
    assert.equal(live[0], h.lastAudio());
    assert.equal(live[0].loop, true);
  }
  await new Promise((resolve) => setTimeout(resolve, 60));
  const active = h.lastAudio();
  assert.equal(active.volume, 0.7, 'fade-in completes at the master volume');
  assert.equal(active.listeners.get('error').size, 1);
  for (const audio of h.audios) {
    if (audio === active) continue;
    assert.equal(audio.paused, true);
    assert.equal(audio.src, '');
    assert.equal(audio.listeners.get('error').size, 0);
  }
  h.engine.removeTrack();
  assert.equal(active.paused, true);
  assert.equal(active.src, '');
  assert.equal(active.listeners.get('error').size, 0);
  assert.equal(h.audios.filter((audio) => audio.src !== '').length, 0);
});

test('built-in errors are reported safely and leave a good track playing', async () => {
  const h = createHarness({
    builtinErrors: {
      'assets/music/celestial-bloom.mp3': true,
    },
  });

  const unknown = await h.engine.loadBuiltin('not-a-track');
  assert.equal(unknown.ok, false);
  assert.match(unknown.message, /not available/i);
  assert.equal(h.engine.snapshot().status, 'empty');

  await h.engine.loadBuiltin('cosmic-awakening');
  const audio = h.lastAudio();
  h.engine.setPlaying(true);
  h.engine.sync(clockState({ storyTime: 15 }));
  await flush();
  assert.equal(audio.paused, false);

  const failed = await h.engine.loadBuiltin('celestial-bloom');
  assert.equal(failed.ok, false);
  assert.match(failed.message, /built-in soundtrack/i);
  const snap = h.engine.snapshot();
  assert.equal(snap.errorKind, 'decode');
  assert.equal(snap.sourceKind, 'builtin');
  assert.equal(snap.trackId, 'cosmic-awakening', 'previous track is preserved');
  assert.equal(snap.playing, true);
  assert.equal(h.engine.snapshot().loading, false);

  // Playback refusal still surfaces the Stage 3 blocked message.
  const blocked = createHarness();
  await blocked.engine.loadBuiltin('cosmic-awakening');
  const denied = Object.assign(new Error('denied'), { name: 'NotAllowedError' });
  blocked.lastAudio().playError = denied;
  blocked.engine.setPlaying(true);
  blocked.engine.sync(clockState({ storyTime: 5 }));
  await flush();
  assert.match(blocked.engine.snapshot().error, /blocked music playback/i);
  assert.equal(blocked.engine.snapshot().playing, false);
});

test('restoring an unreadable stashed custom file clears the stash and revokes it', async () => {
  const h = createHarness();
  await h.engine.loadFile(mp3({ name: 'broken-later.mp3', testDuration: 40 }));
  await h.engine.loadBuiltin('cosmic-awakening');
  assert.equal(h.engine.snapshot().hasStashedCustom, true);

  h.resources.get('blob:test/1').error = true;
  const result = await h.engine.restoreCustom();
  assert.equal(result.ok, false);
  assert.match(result.message, /Could not read this MP3/i);
  assert.equal(h.engine.snapshot().hasStashedCustom, false);
  assert.equal(h.engine.snapshot().stashedCustomName, '');
  assert.equal(h.engine.snapshot().sourceKind, 'builtin', 'good built-in remains');
  assert.deepEqual(h.stats(), { created: 1, revoked: 1, activeUrls: 0 });
});

test('dispose releases built-in elements without touching object URLs', async () => {
  const h = createHarness();
  await h.engine.loadBuiltin('crystal-dreams');
  const audio = h.lastAudio();
  h.engine.setPlaying(true);
  h.engine.sync(clockState({ storyTime: 5 }));
  await flush();
  assert.equal(audio.paused, false);

  h.engine.dispose();
  assert.equal(audio.paused, true);
  assert.equal(audio.src, '');
  assert.equal(audio.listeners.get('error').size, 0);
  assert.deepEqual(h.stats(), { created: 0, revoked: 0, activeUrls: 0 });
});
