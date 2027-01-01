import { createRng } from '../core/random.js?v=9';
import { COLORS, rgba } from './palette.js?v=10';
import { glowSprite } from './sprites.js?v=12';

const METEOR_SEED = 0x6d657465;
const FIRST_START = 3.8;
const FIRST_SPAN = 3.4;
const GAP_MIN = 8;
const GAP_SPAN = 8;
const DURATION_MIN = 0.8;
const DURATION_SPAN = 0.35;
const QUIET_ZONE_START = 44;

/*
 * Milestone 9 — deterministic cycle schedule.
 *
 * Every meteor is generated up front from a fixed seed and the loop cycle
 * index, in normalized viewport coordinates. Drawing is a pure function of
 * story time: nothing spawns, splices or remembers state, and the schedule
 * always finishes before the quiet zone leading into the loop seam.
 */
function buildSchedule(cycleIndex) {
  const seed = (METEOR_SEED ^ Math.imul((cycleIndex | 0) + 1, 0x9e3779b1)) >>> 0;
  const rng = createRng(seed);
  const events = [];
  let start = FIRST_START + rng() * FIRST_SPAN;

  while (start < QUIET_ZONE_START - DURATION_MIN) {
    const direction = rng() < 0.5 ? 1 : -1;
    const angle = 0.35 + rng() * 0.17;
    const speedFactor = 0.46 + rng() * 0.14;
    const duration = DURATION_MIN + rng() * DURATION_SPAN;
    const startX = direction > 0 ? 0.05 + rng() * 0.34 : 0.95 - rng() * 0.34;
    const startY = 0.06 + rng() * 0.2;

    if (start + duration > QUIET_ZONE_START) break;
    events.push({
      start,
      duration,
      direction,
      angle,
      speedFactor,
      startX,
      startY,
    });
    start += GAP_MIN + rng() * GAP_SPAN;
  }

  return events;
}

export function createMeteorLayer() {
  let schedule = [];
  let scheduleCycle = -1;
  let headSprite = null;

  function resize() {
    /* Schedules are normalized, so a resize only changes pixel conversion. */
    scheduleCycle = -1;
    schedule = [];
  }

  function scheduleFor(cycleIndex) {
    const cycle = cycleIndex | 0;
    if (cycle !== scheduleCycle) {
      scheduleCycle = cycle;
      schedule = buildSchedule(cycle);
    }
    return schedule;
  }

  function draw(ctx, width, height, time, opacity = 1, cycleIndex = 0) {
    if (opacity <= 0.002) return;
    const events = scheduleFor(cycleIndex);
    if (!events.length) return;

    /* Pick only the events overlapping the current story second. */
    let active = null;
    for (let i = 0; i < events.length; i += 1) {
      const event = events[i];
      if (time > event.start && time < event.start + event.duration) {
        active = event;
        break;
      }
    }
    if (!active) return;

    if (!headSprite) headSprite = glowSprite('ice');

    const diagonal = Math.hypot(width, height);
    const direction = active.direction;
    const speed = diagonal * active.speedFactor;
    const vx = direction * Math.cos(active.angle) * speed;
    const vy = Math.sin(active.angle) * speed;
    const startX = width * active.startX;
    const startY = height * active.startY;
    const length = Math.min(230, Math.max(86, diagonal * 0.17));
    const progress = (time - active.start) / active.duration;

    const travel = 1 - Math.pow(1 - progress, 1.7);
    const x = startX + vx * active.duration * travel;
    const y = startY + vy * active.duration * travel;
    const dx = vx / speed;
    const dy = vy / speed;
    const tailLength = length * (0.35 + 0.65 * Math.min(1, progress * 2.4));
    const tailX = x - dx * tailLength;
    const tailY = y - dy * tailLength;
    const alpha =
      Math.pow(Math.sin(Math.PI * progress), 0.7) * (1 - progress * 0.2) * opacity;
    if (alpha <= 0.0005) return;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    const halo = ctx.createLinearGradient(tailX, tailY, x, y);
    halo.addColorStop(0, rgba(COLORS.blue, 0));
    halo.addColorStop(0.55, rgba(COLORS.blue, alpha * 0.15));
    halo.addColorStop(1, rgba(COLORS.ice, alpha * 0.5));
    ctx.strokeStyle = halo;
    ctx.lineWidth = 3.8;
    ctx.beginPath();
    ctx.moveTo(tailX, tailY);
    ctx.lineTo(x, y);
    ctx.stroke();

    const core = ctx.createLinearGradient(tailX, tailY, x, y);
    core.addColorStop(0, rgba(COLORS.ice, 0));
    core.addColorStop(0.45, rgba(COLORS.ice, alpha * 0.32));
    core.addColorStop(0.88, rgba(COLORS.white, alpha * 0.94));
    core.addColorStop(1, rgba(COLORS.white, alpha));
    ctx.strokeStyle = core;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(tailX, tailY);
    ctx.lineTo(x, y);
    ctx.stroke();

    const headSize = 44 * (0.78 + 0.22 * alpha);
    ctx.globalAlpha = Math.min(1, alpha * 0.95);
    ctx.drawImage(headSprite, x - headSize / 2, y - headSize / 2, headSize, headSize);

    ctx.restore();
  }

  return { resize, draw, scheduleFor };
}
