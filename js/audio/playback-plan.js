import { LOOP } from '../scene/loop-timeline.js?v=13';

/*
 * M10 Stage 4 — pure playback-arrangement foundations.
 *
 * Stage 4 only activates built-in 48-second soundtracks and keeps custom MP3
 * playback in the Stage 3 "Auto" behaviour. The pure helpers below define the
 * arrangements approved for later stages so the Stage 5 engine can adopt them
 * without changing Auto:
 *
 *   auto       Stage 3 behaviour (D > 48 -> first 48 s; D <= 48 -> whole track)
 *   fit        Cinematic loop: segment [S,E] mapped linearly onto 0..48 s
 *   natural    Cinematic loop: segment repeats at its original tempo
 *   continuous whole track plays independently of the story clock
 *
 * No DOM or media APIs are touched here.
 */

export const ARRANGEMENTS = Object.freeze(['auto', 'fit', 'natural', 'continuous']);

/* Conservative HTMLMediaElement playbackRate window (Firefox-safe). */
export const SAFE_RATE_RANGE = Object.freeze({ min: 0.25, max: 4 });

/* The shortest segment Stage 5 accepts for a seamless loop handoff. */
export const MIN_SEGMENT_LENGTH = 2;

export const ARRANGEMENT_COPY = Object.freeze({
  auto: Object.freeze({
    label: 'Auto',
    description: 'Stage 3 behaviour: a track longer than 48 s plays its first 48 s; a shorter track loops whole inside the story cycle.',
  }),
  fit: Object.freeze({
    label: 'Cinematic Fit',
    description: 'Stretches the selected segment across the full 48 s story loop, matching position and playback rate within safe limits.',
  }),
  natural: Object.freeze({
    label: 'Cinematic Natural',
    description: 'Keeps the selected segment at its original tempo and restarts it at the 48 s visual loop boundary.',
  }),
  continuous: Object.freeze({
    label: 'Continuous',
    description: 'Plays the whole track uninterrupted. Visual loops, seeks and scene shortcuts never restart or jump the music.',
  }),
});

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function finiteTime(value) {
  return Number.isFinite(value) ? clamp(value, 0, LOOP.duration) : 0;
}

/** Clamps a requested segment to a valid, non-empty range inside the track. */
export function normalizeSegment(start, end, duration, minLength = MIN_SEGMENT_LENGTH) {
  if (!Number.isFinite(duration) || duration <= 0) {
    return { start: 0, end: 0, length: 0 };
  }
  const min = Math.min(duration, Number.isFinite(minLength) && minLength > 0 ? minLength : 0);
  let a = clamp(Number.isFinite(start) ? start : 0, 0, duration);
  let b = clamp(Number.isFinite(end) ? end : duration, 0, duration);
  if (b - a < min) {
    b = Math.min(duration, a + min);
    a = Math.max(0, b - min);
  }
  return { start: a, end: b, length: b - a };
}

/** The full-track segment used when no custom selection has been applied. */
export function fullSegment(duration) {
  if (!Number.isFinite(duration) || duration <= 0) {
    return { start: 0, end: 0, length: 0 };
  }
  return { start: 0, end: duration, length: duration };
}

/**
 * Validates a requested segment without silently mangling it. Invalid,
 * reversed, out-of-range, zero-length and excessively short selections are
 * rejected with a helpful message; valid input is returned as clean numbers.
 */
export function validateSegment(
  start,
  end,
  duration,
  minLength = MIN_SEGMENT_LENGTH,
) {
  if (!Number.isFinite(duration) || duration <= 0) {
    return { ok: false, message: 'Load an MP3 before choosing a loop segment.', segment: null };
  }
  const a = Number(start);
  const b = Number(end);
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    return { ok: false, message: 'Enter valid start and end times.', segment: null };
  }
  if (a < -1e-6 || b > duration + 1e-6) {
    return {
      ok: false,
      message: 'Keep the segment inside the track duration.',
      segment: null,
    };
  }
  const cleanStart = clamp(a, 0, duration);
  const cleanEnd = clamp(b, 0, duration);
  if (cleanEnd <= cleanStart + 1e-9) {
    return {
      ok: false,
      message: 'The segment needs a start before its end.',
      segment: null,
    };
  }
  const requestedMin =
    Number.isFinite(minLength) && minLength > 0 ? minLength : 0;
  const effectiveMin = Math.min(requestedMin, duration);
  const length = cleanEnd - cleanStart;
  if (length < effectiveMin - 1e-9) {
    return {
      ok: false,
      message: `Choose at least ${effectiveMin.toFixed(1)} s of music for a smooth loop.`,
      segment: null,
    };
  }
  return {
    ok: true,
    message: '',
    segment: { start: cleanStart, end: cleanEnd, length },
  };
}

/**
 * Stage 3 Auto arrangement: a track longer than the loop plays its first 48 s
 * (fit to the story at natural rate); a shorter track loops whole.
 */
export function autoArrangement(duration) {
  if (!Number.isFinite(duration) || duration <= 0) {
    return { mode: 'cinematic', mapping: 'fit', segment: { start: 0, end: 0, length: 0 } };
  }
  if (duration < LOOP.duration - 1e-6) {
    return {
      mode: 'cinematic',
      mapping: 'natural',
      segment: { start: 0, end: duration, length: duration },
    };
  }
  return {
    mode: 'cinematic',
    mapping: 'fit',
    segment: { start: 0, end: LOOP.duration, length: LOOP.duration },
  };
}

/**
 * Fit mapping: segment [start, end] spans the complete 48-second story cycle.
 * The 48-second boundary belongs to the next cycle and returns to `start`.
 */
export function fitPosition(storyTime, start, end) {
  const length = Math.max(0, end - start);
  if (length <= 0) return start;
  const t = finiteTime(storyTime);
  if (t >= LOOP.duration) return start;
  return start + (t / LOOP.duration) * length;
}

/** Playback rate required to fit a segment to the story cycle at a story speed. */
export function fitRate(storySpeed, start, end) {
  const speed = Number.isFinite(storySpeed) && storySpeed > 0 ? storySpeed : 1;
  const length = Math.max(0, end - start);
  return (speed * length) / LOOP.duration;
}

/** Natural-tempo mapping: the segment loops on its own length within the cycle. */
export function naturalPosition(storyTime, start, end) {
  const length = Math.max(0, end - start);
  if (length <= 0) return start;
  const t = finiteTime(storyTime);
  const offset = t % length;
  return offset >= length ? start : start + offset;
}

/**
 * Whether a Fit segment can be played at a story speed inside the given rate
 * window. Later stages use this to advise on segment length.
 */
export function fitFeasibility(storySpeed, start, end, range = SAFE_RATE_RANGE) {
  const rate = fitRate(storySpeed, start, end);
  const min = range && Number.isFinite(range.min) ? range.min : 0.25;
  const max = range && Number.isFinite(range.max) ? range.max : 4;
  return { rate, supported: rate > 0 && rate >= min - 1e-9 && rate <= max + 1e-9 };
}

/** Human-readable warning when Cinematic Fit cannot safely hit 48 s. */
export function fitWarning(storySpeed, start, end, range = SAFE_RATE_RANGE) {
  const length = Math.max(0, end - start);
  if (length <= 0) {
    return 'Choose a valid segment to fit across the 48 s story.';
  }
  const feasibility = fitFeasibility(storySpeed, start, end, range);
  if (feasibility.supported) return '';
  const min = range && Number.isFinite(range.min) ? range.min : SAFE_RATE_RANGE.min;
  const max = range && Number.isFinite(range.max) ? range.max : SAFE_RATE_RANGE.max;
  const needed = feasibility.rate;
  const direction =
    needed < min
      ? 'too short for this story speed'
      : 'too long for this story speed';
  const shown = Number.isFinite(needed) ? needed.toFixed(2) : '0.00';
  return `Cinematic Fit would need ${shown}× playback (safe range ${min}×–${max}×); this selection is ${direction}, so it falls back to original tempo instead.`;
}

/**
 * Resolves the concrete cinematic plan for the current arrangement, track,
 * applied segment and story speed. User-selected segments only affect Fit and
 * Natural; Auto and Continuous explicitly ignore them.
 */
export function resolveArrangement({
  arrangement = 'auto',
  segment = null,
  duration,
  storySpeed = 1,
} = {}) {
  const modeName = ARRANGEMENTS.includes(arrangement) ? arrangement : 'auto';
  const speed =
    Number.isFinite(storySpeed) && storySpeed > 0 ? storySpeed : 1;
  const safeDuration =
    Number.isFinite(duration) && duration > 0 ? duration : 0;
  const full = fullSegment(safeDuration);

  if (modeName === 'continuous') {
    return {
      arrangement: 'continuous',
      mode: 'continuous',
      mapping: 'continuous',
      requestedMapping: 'continuous',
      segment: { ...full },
      feasible: true,
      warning: '',
      requestedRate: speed,
      rate: speed,
    };
  }

  if (modeName === 'auto') {
    const auto = autoArrangement(safeDuration);
    const rawRate = planRate(auto, speed);
    return {
      arrangement: 'auto',
      mode: auto.mode,
      mapping: auto.mapping,
      requestedMapping: auto.mapping,
      segment: { ...auto.segment },
      feasible: true,
      warning: '',
      requestedRate: rawRate,
      rate: rawRate,
    };
  }

  let chosen = full;
  if (
    segment &&
    Number.isFinite(segment.start) &&
    Number.isFinite(segment.end) &&
    safeDuration > 0
  ) {
    chosen = normalizeSegment(segment.start, segment.end, safeDuration);
  }

  if (modeName === 'fit') {
    const feasibility = fitFeasibility(speed, chosen.start, chosen.end);
    const warning = feasibility.supported
      ? ''
      : fitWarning(speed, chosen.start, chosen.end);
    /* An unsafe fit would require constant seeking to chase the clock. Falling
       back to original-tempo looping keeps playback smooth and click-free. */
    return {
      arrangement: 'fit',
      mode: 'cinematic',
      mapping: feasibility.supported ? 'fit' : 'natural',
      requestedMapping: 'fit',
      segment: chosen,
      feasible: feasibility.supported,
      warning,
      requestedRate: feasibility.rate,
      rate: feasibility.supported ? feasibility.rate : speed,
    };
  }

  return {
    arrangement: 'natural',
    mode: 'cinematic',
    mapping: 'natural',
    requestedMapping: 'natural',
    segment: chosen,
    feasible: true,
    warning: '',
    requestedRate: speed,
    rate: speed,
  };
}

/**
 * Shortest signed distance between an audio position and the expected one,
 * wrapped over the segment length rather than the whole track.
 */
export function segmentDrift(audioTime, expected, start, end) {
  const length = Math.max(0, end - start);
  if (length <= 0) return 0;
  if (!Number.isFinite(audioTime)) return expected;
  let diff = audioTime - expected;
  if (diff > length / 2) diff -= length;
  if (diff < -length / 2) diff += length;
  return diff;
}

/** Closed-form expected audio position, or null in Continuous mode. */
export function expectedPosition(plan, storyTime) {
  if (!plan || plan.mode === 'continuous') return null;
  const start = plan.segment ? plan.segment.start : 0;
  const end = plan.segment ? plan.segment.end : 0;
  return plan.mapping === 'fit'
    ? fitPosition(storyTime, start, end)
    : naturalPosition(storyTime, start, end);
}

/** Playback rate for a plan at a story speed (Continuous follows story speed). */
export function planRate(plan, storySpeed) {
  const speed = Number.isFinite(storySpeed) && storySpeed > 0 ? storySpeed : 1;
  if (plan && plan.mode !== 'continuous' && plan.mapping === 'fit') {
    return fitRate(speed, plan.segment.start, plan.segment.end);
  }
  return speed;
}
