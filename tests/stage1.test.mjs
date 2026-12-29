import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LOOP,
  PLAYBACK_SPEEDS,
  createLoopTimeline,
} from '../js/scene/loop-timeline.js';
import { SHARDS } from '../js/scene/crystal-shards.js';
import { FORMATION } from '../js/scene/crystal-formation.js';
import { MAGICAL } from '../js/scene/magical-lake.js';
import { qualityFor, resolveQualityDpr } from '../js/scene/field.js';

const EPSILON = 1e-9;

function close(actual, expected, message) {
  assert.ok(
    Math.abs(actual - expected) < EPSILON,
    `${message ?? 'values differ'}: expected ${expected}, received ${actual}`,
  );
}

test('starts playing at 1x with independent clocks at zero', () => {
  const timeline = createLoopTimeline();
  assert.deepEqual(timeline.snapshot(), {
    storyTime: 0,
    ambientTime: 0,
    cycleIndex: 0,
    paused: false,
    speed: 1,
  });
});

test('seek reaches every scene boundary without changing ambient or cycle', () => {
  const boundaries = [
    ['Cosmic Awakening', 0],
    ['Floating Crystal Shards', SHARDS.start],
    ['Crystal Formation', FORMATION.start],
    ['Grand Bloom', MAGICAL.start],
    ['Magical Lake', MAGICAL.settleAt],
    ['Starlight Return', LOOP.returnStart],
    ['Loop seam', LOOP.duration],
  ];

  for (const [name, time] of boundaries) {
    const timeline = createLoopTimeline();
    timeline.advance(3.25);
    const clock = timeline.seek(time);
    close(clock.storyTime, time, `${name} story time`);
    close(clock.ambientTime, 3.25, `${name} ambient time`);
    assert.equal(clock.cycleIndex, 0, `${name} cycle index`);

    timeline.advance(0.1);
    const after = timeline.snapshot();
    if (time >= LOOP.duration) {
      close(after.storyTime, 0.1, `${name} natural wrap`);
      assert.equal(after.cycleIndex, 1, `${name} natural wrap cycle`);
    } else {
      close(after.storyTime, time + 0.1, `${name} continuing story`);
      assert.equal(after.cycleIndex, 0, `${name} continuing cycle`);
    }
  }
});

test('seek is immediate while playing and does not move ambient time', () => {
  const timeline = createLoopTimeline();
  timeline.advance(2);
  timeline.setSpeed(2);
  const sought = timeline.seek(30);
  close(sought.storyTime, 30);
  close(sought.ambientTime, 2);
  assert.equal(sought.paused, false);

  const next = timeline.advance(0.5);
  close(next.storyTime, 31);
  close(next.ambientTime, 3);
  assert.equal(next.cycleIndex, 0);
});

test('pause freezes both clocks and seek while paused remains paused', () => {
  const timeline = createLoopTimeline();
  timeline.advance(1);
  const paused = timeline.pause();
  assert.equal(paused.paused, true);

  const frozen = timeline.advance(5);
  close(frozen.storyTime, 1);
  close(frozen.ambientTime, 1);
  assert.equal(frozen.cycleIndex, 0);

  const sought = timeline.seek(30);
  close(sought.storyTime, 30);
  close(sought.ambientTime, 1);
  assert.equal(sought.paused, true);

  const stillFrozen = timeline.advance(5);
  close(stillFrozen.storyTime, 30);
  close(stillFrozen.ambientTime, 1);

  const resumed = timeline.resume();
  assert.equal(resumed.paused, false);
  const next = timeline.advance(0.25);
  close(next.storyTime, 30.25);
  close(next.ambientTime, 1.25);
});

test('all playback speeds scale both clocks', () => {
  assert.deepEqual([...PLAYBACK_SPEEDS], [0.5, 1, 1.5, 2]);

  for (const speed of PLAYBACK_SPEEDS) {
    const timeline = createLoopTimeline();
    const set = timeline.setSpeed(speed);
    assert.equal(set.speed, speed);
    const clock = timeline.advance(0.8);
    close(clock.storyTime, 0.8 * speed, `${speed}x story`);
    close(clock.ambientTime, 0.8 * speed, `${speed}x ambient`);
    assert.equal(clock.cycleIndex, 0, `${speed}x cycle`);
  }
});

test('unsupported speeds and invalid seek inputs are ignored or clamped', () => {
  const timeline = createLoopTimeline();
  timeline.advance(4);
  assert.equal(timeline.setSpeed(3).speed, 1);
  assert.equal(timeline.setSpeed(0).speed, 1);
  assert.equal(timeline.setSpeed(Number.NaN).speed, 1);
  close(timeline.advance(1).storyTime, 5);

  close(timeline.seek(-10).storyTime, 0);
  close(timeline.seek(LOOP.duration + 10).storyTime, LOOP.duration);
  close(timeline.seek(Number.NaN).storyTime, 0);
  assert.equal(timeline.snapshot().cycleIndex, 0);
  assert.equal(timeline.snapshot().paused, false);
});

test('repeated natural wraps are the only source of cycle changes', () => {
  const timeline = createLoopTimeline();
  for (let i = 0; i < 480; i += 1) timeline.advance(0.25);

  let clock = timeline.snapshot();
  close(clock.storyTime, 24);
  close(clock.ambientTime, 120);
  assert.equal(clock.cycleIndex, 2);

  timeline.setSpeed(2);
  clock = timeline.advance(20);
  close(clock.storyTime, 16);
  close(clock.ambientTime, 160);
  assert.equal(clock.cycleIndex, 3);

  timeline.setSpeed(1);
  clock = timeline.advance(LOOP.duration * 2);
  close(clock.storyTime, 16);
  close(clock.ambientTime, 256);
  assert.equal(clock.cycleIndex, 5);

  clock = timeline.seek(LOOP.duration);
  assert.equal(clock.cycleIndex, 5);
  clock = timeline.seek(0);
  assert.equal(clock.cycleIndex, 5);
});

test('reduced-motion resume keeps ambient phase and respects pause state', () => {
  const timeline = createLoopTimeline();
  timeline.advance(12.5);
  timeline.setSpeed(2);
  const resumed = timeline.resumeFromStill();
  close(resumed.storyTime, LOOP.resumeAt);
  close(resumed.ambientTime, 12.5);
  assert.equal(resumed.speed, 2);
  assert.equal(resumed.paused, false);

  timeline.pause();
  const stillPaused = timeline.resumeFromStill();
  close(stillPaused.storyTime, LOOP.resumeAt);
  close(stillPaused.ambientTime, 12.5);
  assert.equal(stillPaused.paused, true);
  close(timeline.advance(1).storyTime, LOOP.resumeAt);
});

test('auto quality preserves the Milestone 9 budgets exactly', () => {
  assert.deepEqual(qualityFor(1440, 900), {
    areaFactor: 1,
    scale: 1,
    staticDust: 13500,
    dust: 920,
    stars: 128,
    crystals: 22,
    bokeh: 24,
  });
  assert.deepEqual(qualityFor(390, 844), {
    areaFactor: 0.5039657542745156,
    scale: 0.68,
    staticDust: 6804,
    dust: 464,
    stars: 65,
    crystals: 11,
    bokeh: 17,
  });

  close(resolveQualityDpr(1440, 900, 1, 'auto'), 1);
  close(resolveQualityDpr(1440, 900, 2, 'auto'), 2);
  close(
    resolveQualityDpr(3840, 2160, 2, 'auto'),
    Math.sqrt(9_000_000 / (3840 * 2160)),
  );
  assert.deepEqual(qualityFor(1440, 900, 'bogus'), qualityFor(1440, 900, 'auto'));
  assert.equal(resolveQualityDpr(1440, 900, 2, 'bogus'), 2);
});

test('explicit quality presets scale density and DPR below auto', () => {
  const auto = qualityFor(2560, 1440, 'auto');
  const medium = qualityFor(2560, 1440, 'medium');
  const low = qualityFor(2560, 1440, 'low');

  assert.ok(medium.staticDust < auto.staticDust);
  assert.ok(low.staticDust < medium.staticDust);
  assert.ok(resolveQualityDpr(2560, 1440, 2, 'high') > resolveQualityDpr(2560, 1440, 2, 'auto'));
  assert.ok(resolveQualityDpr(3840, 2160, 2, 'medium') < resolveQualityDpr(3840, 2160, 2, 'auto'));
  assert.ok(resolveQualityDpr(3840, 2160, 2, 'low') < resolveQualityDpr(3840, 2160, 2, 'medium'));
  assert.ok(resolveQualityDpr(3840, 2160, 2, 'low') >= 0.5);
});
