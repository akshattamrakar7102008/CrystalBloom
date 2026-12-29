import { MAGICAL } from './magical-lake.js?v=13';

/*
 * Milestone 9 — seamless loop clock and return choreography.
 *
 * The story clock carries the M1–M8 timeline and wraps every 48 seconds.
 * The ambient clock carries persistent sky motion and never wraps. Keeping
 * them separate lets the starfield breathe continuously through the seam.
 */
export const LOOP = Object.freeze({
  finalHoldStart: MAGICAL.settleAt,
  returnStart: 42,
  returnDuration: 6,
  duration: 48,
  /* Leaving the reduced-motion still resumes inside the final hold. */
  resumeAt: 40.5,
});

/* The playback rates offered by the cinematic controls. */
export const PLAYBACK_SPEEDS = Object.freeze([0.5, 1, 1.5, 2]);

/*
 * Independent presence windows for the return. Each curve is 1 before its
 * window and reaches exactly 0 at its end; no milestone progress is rewound.
 */
export const RETURN_WINDOWS = Object.freeze({
  cosmic: Object.freeze([42.2, 45.8]),
  network: Object.freeze([42.2, 45.2]),
  formation: Object.freeze([42.4, 44.8]),
  field: Object.freeze([42.4, 45.2]),
  atmosphere: Object.freeze([42.4, 45.4]),
  lake: Object.freeze([42.5, 45.6]),
  mountains: Object.freeze([42.6, 45.6]),
  aurora: Object.freeze([42.7, 45.8]),
  flower: Object.freeze([43.0, 46.0]),
});

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function smoothstep(edge0, edge1, value) {
  const t = clamp((value - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function fadeOut(time, window) {
  return 1 - smoothstep(window[0], window[1], time);
}

/** Pure return-compositing values for a story time in [0, LOOP.duration]. */
export function resolveReturn(time) {
  const t = clamp(Number.isFinite(time) ? time : 0, 0, LOOP.duration);
  const cosmicRecovery = smoothstep(
    RETURN_WINDOWS.cosmic[0],
    RETURN_WINDOWS.cosmic[1],
    t,
  );

  return {
    returning: t >= LOOP.returnStart,
    progress: clamp((t - LOOP.returnStart) / LOOP.returnDuration, 0, 1),
    cosmicRecovery,
    network: fadeOut(t, RETURN_WINDOWS.network),
    formation: fadeOut(t, RETURN_WINDOWS.formation),
    field: fadeOut(t, RETURN_WINDOWS.field),
    atmosphere: fadeOut(t, RETURN_WINDOWS.atmosphere),
    lake: fadeOut(t, RETURN_WINDOWS.lake),
    mountains: fadeOut(t, RETURN_WINDOWS.mountains),
    aurora: fadeOut(t, RETURN_WINDOWS.aurora),
    flower: fadeOut(t, RETURN_WINDOWS.flower),
  };
}

/*
 * Clock owner. `advance` is called only by the running rAF loop, so hidden
 * tabs, explicit pauses and reduced-motion pauses never accumulate wall-clock
 * time. The story clock is the only clock controls may seek; the ambient clock
 * keeps running continuously so persistent sky layers never jump.
 */
export function createLoopTimeline() {
  let storyTime = 0;
  let ambientTime = 0;
  let cycleIndex = 0;
  let paused = false;
  let speed = 1;

  function advance(dt) {
    if (paused) return snapshot();

    const elapsed = Number.isFinite(dt) && dt > 0 ? dt : 0;
    const step = elapsed * speed;
    if (step <= 0) return snapshot();

    ambientTime += step;
    storyTime += step;
    if (storyTime >= LOOP.duration) {
      const cycles = Math.floor(storyTime / LOOP.duration);
      storyTime -= cycles * LOOP.duration;
      cycleIndex += cycles;
    }
    return snapshot();
  }

  function pause() {
    paused = true;
    return snapshot();
  }

  function resume() {
    paused = false;
    return snapshot();
  }

  /*
   * Seeking only moves the story clock, leaving the ambient phase and cycle
   * counter untouched. The inclusive end position renders the seam without
   * counting as a wrap; the next running frame carries it naturally into 0.
   */
  function seek(time) {
    const next = Number.isFinite(time) ? time : 0;
    storyTime = clamp(next, 0, LOOP.duration);
    return snapshot();
  }

  function setSpeed(nextSpeed) {
    if (PLAYBACK_SPEEDS.includes(nextSpeed)) speed = nextSpeed;
    return snapshot();
  }

  /*
   * Disabling reduced motion restarts inside the final hold. The ambient
   * clock deliberately keeps its frozen phase so persistent sky layers do not
   * jump when motion resumes.
   */
  function resumeFromStill() {
    storyTime = LOOP.resumeAt;
    return snapshot();
  }

  function snapshot() {
    return { storyTime, ambientTime, cycleIndex, paused, speed };
  }

  return {
    advance,
    pause,
    resume,
    seek,
    setSpeed,
    resumeFromStill,
    snapshot,
  };
}
