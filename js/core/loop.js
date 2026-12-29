/**
 * A pause-aware requestAnimationFrame loop.
 * Elapsed time only advances while the loop is running, so tab switches and
 * reduced-motion pauses never create a time jump on resume.
 */
export function createLoop(onFrame) {
  let rafId = 0;
  let running = false;
  let lastFrame = 0;
  let elapsed = 0;

  function frame(now) {
    if (!running) return;

    const dt = Math.min(0.05, Math.max(0, (now - lastFrame) / 1000));
    lastFrame = now;
    elapsed += dt;

    onFrame(elapsed, dt);
    rafId = requestAnimationFrame(frame);
  }

  return {
    start() {
      if (running) return;
      running = true;
      lastFrame = performance.now();
      rafId = requestAnimationFrame(frame);
    },

    stop() {
      if (!running) return;
      running = false;
      cancelAnimationFrame(rafId);
    },

    isRunning() {
      return running;
    },
  };
}
