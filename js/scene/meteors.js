import { COLORS, rgba } from './palette.js?v=4';
import { glowSprite } from './sprites.js?v=4';

/**
 * Occasional, unhurried meteors. They use real elapsed loop time, so pausing
 * the page or enabling reduced motion never leaves a meteor frozen mid-air.
 */
export function createMeteorLayer() {
  let meteors = [];
  let nextSpawn = 5;
  let headSprite = null;

  function resize() {
    meteors = [];
    nextSpawn = 3.8 + Math.random() * 3.4;
  }

  function spawn(width, height, time) {
    const direction = Math.random() < 0.5 ? 1 : -1;
    const angle = 0.35 + Math.random() * 0.17;
    const speed = Math.hypot(width, height) * (0.46 + Math.random() * 0.14);
    const duration = 0.8 + Math.random() * 0.35;
    const startX =
      direction > 0
        ? width * (0.05 + Math.random() * 0.34)
        : width * (0.95 - Math.random() * 0.34);
    const startY = height * (0.06 + Math.random() * 0.2);

    meteors.push({
      start: time,
      x: startX,
      y: startY,
      vx: direction * Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      duration,
      length: Math.min(230, Math.max(86, Math.hypot(width, height) * 0.17)),
    });
  }

  function draw(ctx, width, height, time, opacity = 1) {
    if (opacity <= 0.002) return;
    if (!headSprite) headSprite = glowSprite('ice');

    if (time >= nextSpawn) {
      if (meteors.length < 2) spawn(width, height, time);
      nextSpawn = time + 8 + Math.random() * 8;
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    for (let i = meteors.length - 1; i >= 0; i -= 1) {
      const meteor = meteors[i];
      const progress = (time - meteor.start) / meteor.duration;

      if (progress >= 1) {
        meteors.splice(i, 1);
        continue;
      }

      const travel = 1 - Math.pow(1 - progress, 1.7);
      const x = meteor.x + meteor.vx * meteor.duration * travel;
      const y = meteor.y + meteor.vy * meteor.duration * travel;
      const speed = Math.hypot(meteor.vx, meteor.vy);
      const dx = meteor.vx / speed;
      const dy = meteor.vy / speed;
      const tailLength =
        meteor.length * (0.35 + 0.65 * Math.min(1, progress * 2.4));
      const tailX = x - dx * tailLength;
      const tailY = y - dy * tailLength;
      const alpha =
        Math.pow(Math.sin(Math.PI * progress), 0.7) * (1 - progress * 0.2) * opacity;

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
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }

  return { resize, draw };
}
