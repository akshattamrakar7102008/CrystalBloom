import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MUSIC_DEFAULT_VOLUME,
  circularDrift,
  createMusicEngine,
  mapStoryToAudio,
  validateMp3File,
} from '../js/audio/music-engine.js';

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
    metadataTimeoutMs: 0,
    documentRef,
    windowRef,
    getHidden: () => hidden,
    createObjectURL(file) {
      created += 1;
      const url = `blob:test/${++nextId}`;
      resources.set(url, {
        duration: file.testDuration,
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
    documentRef,
    windowRef,
    setHidden: (value) => {
      hidden = Boolean(value);
    },
    stats: () => ({ created, revoked, activeUrls: resources.size }),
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

test('maps arbitrary track durations onto the 48-second story clock', () => {
  close(mapStoryToAudio(0, 30), 0);
  close(mapStoryToAudio(20.6, 30), 20.6);
  close(mapStoryToAudio(32.45, 30), 2.45);
  close(mapStoryToAudio(47.9, 30), 17.9);
  close(mapStoryToAudio(48, 30), 18);
  assert.equal(mapStoryToAudio(10, 55), 10);
  assert.equal(mapStoryToAudio(10, 45), 10);
  assert.equal(mapStoryToAudio(10, 10), 0);
  assert.ok(mapStoryToAudio(33.3, 0.1) < 0.1);
  assert.equal(mapStoryToAudio(Number.NaN, 30), 0);
  assert.equal(mapStoryToAudio(-5, 30), 0);
  assert.equal(mapStoryToAudio(99, 30), 18);
  assert.equal(mapStoryToAudio(5, 0), 0);
  assert.equal(mapStoryToAudio(5, Number.POSITIVE_INFINITY), 0);
});

test('measures circular drift across a track loop boundary', () => {
  close(circularDrift(10, 10.2, 30), -0.2);
  close(circularDrift(0.05, 29.95, 30), 0.1);
  close(circularDrift(29.95, 0.05, 30), -0.1);
  assert.equal(circularDrift(Number.NaN, 4, 30), 4);
  assert.equal(circularDrift(4, 4, 0), 0);
});

test('validates only plausible MP3 files', () => {
  assert.equal(validateMp3File(mp3()), '');
  assert.equal(validateMp3File(mp3({ name: 'SONG.MP3' })), '');
  assert.equal(validateMp3File(mp3({ type: '' })), '');
  assert.equal(validateMp3File(mp3({ type: 'application/octet-stream' })), '');

  assert.match(validateMp3File(null), /No file/i);
  assert.match(validateMp3File(mp3({ name: 'song.wav', type: 'audio/wav' })), /not an MP3/i);
  assert.match(validateMp3File(mp3({ name: 'song.mp3', type: 'audio/wav' })), /not an MP3/i);
  assert.match(validateMp3File(mp3({ name: 'song.flac', type: 'audio/flac' })), /not an MP3/i);
  assert.match(validateMp3File(mp3({ size: 0 })), /empty/i);
});

test('loads an MP3 locally without autoplay and reports metadata', async () => {
  const h = createHarness();
  h.engine.sync(clockState({ storyTime: 5 }));

  const pending = h.engine.loadFile(mp3({ name: 'aurora.mp3', testDuration: 30 }));
  assert.equal(h.engine.snapshot().loading, true);
  assert.equal(h.engine.snapshot().status, 'loading');
  const result = await pending;

  assert.equal(result.ok, true);
  assert.equal(result.track.name, 'aurora.mp3');
  assert.equal(result.track.duration, 30);
  const snap = h.engine.snapshot();
  assert.equal(snap.status, 'ready');
  assert.equal(snap.name, 'aurora.mp3');
  assert.equal(snap.duration, 30);
  assert.equal(snap.wanted, false);
  assert.equal(snap.playing, false);
  assert.equal(snap.audioTime, 5);
  assert.equal(h.lastAudio().playCalls, 0, 'loading must never autoplay');
  assert.deepEqual(h.stats(), { created: 1, revoked: 0, activeUrls: 1 });
});

test('plays, pauses and resumes in step with the master clock', async () => {
  const h = createHarness();
  await h.engine.loadFile(mp3({ testDuration: 30 }));
  await h.engine.setPlaying(true);
  await flush();
  assert.equal(h.lastAudio().playCalls, 0, 'paused story keeps audio paused');

  const state = clockState({ storyTime: 12 });
  h.engine.sync(state);
  await flush();
  assert.equal(h.lastAudio().playCalls, 1);
  assert.equal(h.engine.snapshot().playing, true);
  assert.equal(h.engine.snapshot().wanted, true);
  assert.equal(h.lastAudio().currentTime, 12);

  h.engine.sync(clockState({ storyTime: 12.2, paused: true }));
  assert.equal(h.lastAudio().paused, true);
  assert.equal(h.engine.snapshot().playing, false);
  assert.equal(h.lastAudio().currentTime, 12.2);

  h.engine.sync(clockState({ storyTime: 12.2, paused: false }));
  await flush();
  assert.equal(h.lastAudio().paused, false);
  assert.equal(h.lastAudio().playCalls, 2);
  assert.equal(h.lastAudio().currentTime, 12.2);

  h.engine.setPlaying(false);
  assert.equal(h.lastAudio().paused, true);
  assert.equal(h.engine.snapshot().wanted, false);
  assert.equal(h.engine.snapshot().playing, false);
});

test('seeks, scene shortcuts and speeds reposition audio without drift', async () => {
  const h = createHarness();
  await h.engine.loadFile(mp3({ testDuration: 100 }));
  h.engine.setPlaying(true);
  h.engine.sync(clockState({ storyTime: 10 }));
  await flush();

  // Seek while playing.
  h.engine.sync(clockState({ storyTime: 32.45 }));
  assert.equal(h.lastAudio().currentTime, 32.45);
  // Seek while paused still repositions audio.
  h.engine.sync(clockState({ storyTime: 42, paused: true }));
  assert.equal(h.lastAudio().currentTime, 42);
  // Scene shortcut while playing.
  h.engine.sync(clockState({ storyTime: 27 }));
  assert.equal(h.lastAudio().currentTime, 27);

  for (const speed of [0.5, 1, 1.5, 2]) {
    h.engine.sync(clockState({ storyTime: 27, speed }));
    assert.equal(h.lastAudio().playbackRate, speed);
    assert.equal(h.engine.snapshot().playbackRate, speed);
  }

  // Drift below tolerance is left alone; larger drift is corrected.
  h.engine.sync(clockState({ storyTime: 27.05, speed: 1 }));
  h.lastAudio().currentTime = 27.15;
  h.engine.sync(clockState({ storyTime: 27.1, speed: 1 }));
  assert.equal(h.lastAudio().currentTime, 27.15);
  h.lastAudio().currentTime = 28.4;
  h.engine.sync(clockState({ storyTime: 27.2, speed: 1 }));
  assert.equal(h.lastAudio().currentTime, 27.2);
  assert.equal(h.lastAudio().currentTime, 27.2);
  assert.equal(h.engine.snapshot().driftCorrections, 1);
});

test('natural visual loop boundaries restart long tracks and loop short ones', async () => {
  // Longer than the story: only the first 48 seconds play each visual cycle.
  const long = createHarness();
  await long.engine.loadFile(mp3({ testDuration: 100 }));
  long.engine.setPlaying(true);
  long.engine.sync(clockState({ storyTime: 47.9, cycleIndex: 0 }));
  await flush();
  assert.equal(long.lastAudio().currentTime, 47.9);
  long.engine.sync(clockState({ storyTime: 0.1, cycleIndex: 1 }));
  assert.equal(long.lastAudio().currentTime, 0.1);
  long.engine.sync(clockState({ storyTime: 2, cycleIndex: 2 }));
  assert.equal(long.lastAudio().currentTime, 2);
  long.engine.sync(clockState({ storyTime: 47.99, cycleIndex: 2 }));
  assert.equal(long.lastAudio().currentTime, 47.99);
  long.engine.sync(clockState({ storyTime: 0.02, cycleIndex: 3 }));
  assert.equal(long.lastAudio().currentTime, 0.02);
  assert.equal(long.engine.snapshot().playing, true);
  assert.equal(long.lastAudio().paused, false);

  // Shorter than the story: audio phase loops inside the 48-second cycle and
  // near-boundary small drift is not mistaken for a real desync.
  const short = createHarness();
  await short.engine.loadFile(mp3({ testDuration: 10 }));
  short.engine.setPlaying(true);
  short.engine.sync(clockState({ storyTime: 9.95 }));
  await flush();
  assert.equal(short.lastAudio().currentTime.toFixed(2), '9.95');
  short.lastAudio().currentTime = 0.02;
  short.engine.sync(clockState({ storyTime: 10.03 }));
  assert.equal(short.lastAudio().currentTime, 0.02, 'wrapped drift is within tolerance');
  assert.equal(short.engine.snapshot().driftCorrections, 0);
  short.engine.sync(clockState({ storyTime: 14 }));
  assert.equal(short.lastAudio().currentTime, 4);
  assert.equal(short.engine.snapshot().playing, true);
});

test('volume and mute apply immediately and survive track replacement', async () => {
  const h = createHarness();
  await h.engine.loadFile(mp3({ name: 'first.mp3', testDuration: 25 }));
  const first = h.audios[0];
  assert.equal(first.volume, MUSIC_DEFAULT_VOLUME);
  assert.equal(first.muted, false);

  h.engine.setVolume(0.35);
  assert.equal(first.volume, 0.35);
  h.engine.setMuted(true);
  assert.equal(first.muted, true);
  assert.equal(h.engine.snapshot().muted, true);
  h.engine.setVolume(Number.NaN);
  assert.equal(h.engine.snapshot().volume, 0.35);

  await h.engine.loadFile(mp3({ name: 'second.mp3', testDuration: 44 }));
  const second = h.audios[1];
  assert.equal(second.volume, 0.35);
  assert.equal(second.muted, true);

  h.engine.setVolume(0.8);
  assert.equal(second.volume, 0.8);
  assert.equal(second.muted, false, 'raising volume unmutes');
  h.engine.toggleMute();
  assert.equal(second.muted, true);
  h.engine.toggleMute();
  assert.equal(second.muted, false);
});

test('replaces tracks, revokes every old URL, and keeps the old track on bad files', async () => {
  const h = createHarness();
  h.engine.sync(clockState({ storyTime: 12 }));
  await h.engine.loadFile(mp3({ name: 'one.mp3', testDuration: 20 }));
  const first = h.audios[0];
  h.engine.setPlaying(true);
  await flush();
  assert.equal(first.paused, false);
  assert.equal(first.currentTime, 12);

  // Unsupported file leaves the active track untouched.
  const badType = await h.engine.loadFile(mp3({ name: 'notes.txt', type: 'text/plain' }));
  assert.equal(badType.ok, false);
  assert.match(h.engine.snapshot().error, /not an MP3/i);
  assert.equal(h.engine.snapshot().name, 'one.mp3');
  assert.deepEqual(h.stats(), { created: 1, revoked: 0, activeUrls: 1 });

  // Unreadable MP3 creates a URL, fails metadata, revokes that URL, keeps old.
  const badDecode = await h.engine.loadFile(
    mp3({ name: 'broken.mp3', testDecodeError: true }),
  );
  assert.equal(badDecode.ok, false);
  assert.match(h.engine.snapshot().error, /Could not read this MP3/i);
  assert.equal(h.engine.snapshot().name, 'one.mp3');
  assert.equal(h.engine.snapshot().playing, true);
  assert.deepEqual(h.stats(), { created: 2, revoked: 1, activeUrls: 1 });

  // Valid replacement swaps in while playback continues from the mapped time.
  const accepted = await h.engine.loadFile(
    mp3({ name: 'two.mp3', testDuration: 30 }),
  );
  assert.equal(accepted.ok, true);
  assert.equal(first.paused, true);
  assert.equal(first.src, '');
  assert.equal(h.engine.snapshot().name, 'two.mp3');
  assert.equal(h.engine.snapshot().playing, true);
  assert.equal(h.engine.snapshot().error, '');
  assert.equal(h.lastAudio().currentTime, 12);
  assert.deepEqual(h.stats(), { created: 3, revoked: 2, activeUrls: 1 });

  // Repeated replacement revokes each previous URL; removal revokes the last.
  for (let i = 0; i < 12; i += 1) {
    await h.engine.loadFile(mp3({ name: `loop-${i}.mp3`, testDuration: 18 + i }));
  }
  const statsAfterLoop = h.stats();
  assert.equal(statsAfterLoop.created, 15);
  assert.equal(statsAfterLoop.revoked, 14);
  assert.equal(statsAfterLoop.activeUrls, 1);

  const removed = h.engine.removeTrack();
  assert.equal(removed.status, 'empty');
  assert.equal(removed.name, '');
  assert.equal(removed.wanted, false);
  assert.equal(removed.playing, false);
  assert.equal(h.lastAudio().paused, true);
  assert.equal(h.lastAudio().src, '');
  assert.deepEqual(h.stats(), { created: 15, revoked: 15, activeUrls: 0 });
  assert.equal(h.engine.setPlaying(true).wanted, false, 'no track means no playback');
});

test('handles blocked playback and media errors gracefully', async () => {
  const h = createHarness();
  await h.engine.loadFile(mp3({ testDuration: 30 }));
  h.engine.sync(clockState({ storyTime: 3 }));
  const audio = h.lastAudio();
  audio.playError = Object.assign(new Error('blocked'), { name: 'NotAllowedError' });

  h.engine.setPlaying(true);
  await flush();
  let snap = h.engine.snapshot();
  assert.equal(snap.playing, false);
  assert.equal(snap.wanted, false);
  assert.match(snap.error, /blocked music playback/i);

  // A blocked attempt is not retried every frame.
  const calls = audio.playCalls;
  h.engine.sync(clockState({ storyTime: 3.1 }));
  h.engine.sync(clockState({ storyTime: 3.2 }));
  assert.equal(audio.playCalls, calls);

  // An explicit user retry clears the playback error and starts audio.
  audio.playError = null;
  h.engine.setPlaying(true);
  await flush();
  snap = h.engine.snapshot();
  assert.equal(snap.playing, true);
  assert.equal(snap.error, '');

  // A runtime media error pauses the track and reports a friendly message.
  audio.emit('error');
  snap = h.engine.snapshot();
  assert.equal(snap.playing, false);
  assert.equal(snap.wanted, false);
  assert.match(snap.error, /could not be played/i);
});

test('pauses on reduced motion and hidden tabs, then resumes in sync', async () => {
  const h = createHarness();
  await h.engine.loadFile(mp3({ testDuration: 30 }));
  h.engine.setPlaying(true);
  h.engine.sync(clockState({ storyTime: 8 }), { reduceMotion: false });
  await flush();
  assert.equal(h.lastAudio().paused, false);

  // Reduced motion prevents playback and pauses active audio.
  h.engine.sync(clockState({ storyTime: 8 }), { reduceMotion: true });
  assert.equal(h.lastAudio().paused, true);
  assert.equal(h.engine.snapshot().playing, false);
  assert.equal(h.engine.snapshot().wanted, true);

  // Seeking while paused under reduced motion repositions audio.
  h.engine.sync(clockState({ storyTime: 40.5 }), { reduceMotion: true });
  assert.equal(h.lastAudio().currentTime, 10.5);

  h.engine.sync(clockState({ storyTime: 40.5 }), { reduceMotion: false });
  await flush();
  assert.equal(h.lastAudio().paused, false);
  assert.equal(h.lastAudio().currentTime, 10.5);

  // Hidden tab pauses immediately via visibilitychange.
  h.setHidden(true);
  h.documentRef.dispatch('visibilitychange');
  assert.equal(h.lastAudio().paused, true);
  assert.equal(h.engine.snapshot().playing, false);
  assert.equal(h.lastAudio().playCalls, 2, 'hidden tab does not trigger play');

  // Visible again: same story time, playback restarts from the mapped spot.
  h.setHidden(false);
  h.engine.sync(clockState({ storyTime: 12 }), { reduceMotion: false });
  await flush();
  assert.equal(h.lastAudio().paused, false);
  assert.equal(h.lastAudio().currentTime, 12);

  // pagehide pauses as well.
  h.windowRef.dispatch('pagehide');
  assert.equal(h.lastAudio().paused, true);
});

test('dispose pauses audio, revokes the active URL and removes listeners', async () => {
  const h = createHarness();
  await h.engine.loadFile(mp3({ testDuration: 20 }));
  h.engine.sync(clockState({ storyTime: 4 }));
  await flush();
  assert.equal(h.stats().activeUrls, 1);

  h.engine.dispose();
  assert.equal(h.lastAudio().paused, true);
  assert.equal(h.lastAudio().src, '');
  assert.deepEqual(h.stats(), { created: 1, revoked: 1, activeUrls: 0 });
});
