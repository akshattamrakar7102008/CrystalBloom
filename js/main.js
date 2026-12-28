import { createLoop } from './core/loop.js?v=9';
import { clamp } from './core/random.js?v=9';
import { createCosmicScene } from './scene/cosmic-scene.js?v=9';
import { createLoopTimeline } from './scene/loop-timeline.js?v=9';

function bootstrap() {
  const canvas = document.querySelector('#cosmos-canvas');
  const stage = document.querySelector('[data-cosmos]');
  if (!canvas || !stage) return;

  const scene = createCosmicScene(canvas);
  if (!scene) return;

  const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reduceMotion = motionPreference.matches;
  const timeline = createLoopTimeline();
  let resizeQueued = false;
  let touchActive = false;

  const loop = createLoop((_time, dt) => {
    const clock = timeline.advance(dt);
    scene.render(
      clock.storyTime,
      dt,
      reduceMotion,
      clock.ambientTime,
      clock.cycleIndex,
    );
  });

  function drawStill() {
    const clock = timeline.snapshot();
    scene.render(
      clock.storyTime,
      0,
      reduceMotion,
      clock.ambientTime,
      clock.cycleIndex,
    );
  }

  function handleResize() {
    if (resizeQueued) return;
    resizeQueued = true;

    requestAnimationFrame(() => {
      resizeQueued = false;
      if (scene.resize()) drawStill();
    });
  }

  function pointerToScene(event) {
    const nx = (event.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    const ny = (event.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
    return [nx, ny];
  }

  function releasePointer() {
    touchActive = false;
    scene.setPointer(0, 0, false);
  }

  /* ------------------------------------------------------------------ *
   *  Device orientation (mobile tilt for background parallax).
   *  Only used when the hardware exposes it and permission is granted;
   *  otherwise the sky falls back to autonomous drift and touch input.
   * ------------------------------------------------------------------ */
  const hasOrientation = typeof window.DeviceOrientationEvent !== 'undefined';
  let orientationReady = false;

  function handleOrientation(event) {
    if (reduceMotion || !orientationReady) return;
    if (event.gamma == null || event.beta == null) return;
    if (touchActive) return;

    /* gamma: left/right tilt (-90..90); beta: front/back tilt (~45 is a relaxed hold). */
    const x = clamp(event.gamma / 30, -1, 1) * 0.85;
    const y = clamp((event.beta - 45) / 32, -1, 1) * 0.85;
    scene.setOrientation(x, y);
  }

  function enableOrientation() {
    if (orientationReady || !hasOrientation) return;
    orientationReady = true;
    window.addEventListener('deviceorientation', handleOrientation, { passive: true });
  }

  if (hasOrientation) {
    if (typeof window.DeviceOrientationEvent.requestPermission === 'function') {
      /* iOS 13+: the permission prompt has to come from a user gesture. */
      const requestOnGesture = () => {
        window.removeEventListener('pointerdown', requestOnGesture);
        window.removeEventListener('touchstart', requestOnGesture);
        if (reduceMotion) return;
        Promise.resolve(window.DeviceOrientationEvent.requestPermission())
          .then((result) => {
            if (result === 'granted') enableOrientation();
          })
          .catch(() => {});
      };
      window.addEventListener('pointerdown', requestOnGesture, { passive: true });
      window.addEventListener('touchstart', requestOnGesture, { passive: true });
    } else {
      /* Android and other browsers start the stream without a prompt. */
      enableOrientation();
    }
  }

  /* ------------------------------------------------------------------ *
   *  Pointer + touch input
   * ------------------------------------------------------------------ */
  window.addEventListener(
    'pointermove',
    (event) => {
      if (reduceMotion) return;
      if (event.pointerType === 'touch') touchActive = true;
      const [nx, ny] = pointerToScene(event);
      scene.setPointer(nx, ny, true);
    },
    { passive: true },
  );

  window.addEventListener(
    'pointerdown',
    (event) => {
      if (reduceMotion) return;
      if (event.pointerType === 'touch') touchActive = true;
      const [nx, ny] = pointerToScene(event);
      scene.setPointer(nx, ny, true);
    },
    { passive: true },
  );

  const handlePointerEnd = (event) => {
    if (event.pointerType === 'touch') releasePointer();
  };
  window.addEventListener('pointerup', handlePointerEnd, { passive: true });
  window.addEventListener('pointercancel', handlePointerEnd, { passive: true });

  /* Touch fallback for browsers that still cancel pointer events during a drag. */
  const touchFromEvent = (event) => {
    const touch = event.touches && event.touches[0];
    if (!touch) return;
    const nx = (touch.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    const ny = (touch.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
    scene.setPointer(nx, ny, true);
  };

  window.addEventListener(
    'touchstart',
    (event) => {
      if (reduceMotion) return;
      touchActive = true;
      touchFromEvent(event);
    },
    { passive: true },
  );
  window.addEventListener(
    'touchmove',
    (event) => {
      if (reduceMotion) return;
      touchActive = true;
      touchFromEvent(event);
    },
    { passive: true },
  );
  const handleTouchEnd = (event) => {
    if (!event.touches || event.touches.length === 0) releasePointer();
  };
  window.addEventListener('touchend', handleTouchEnd, { passive: true });
  window.addEventListener('touchcancel', handleTouchEnd, { passive: true });

  document.documentElement.addEventListener('pointerleave', (event) => {
    if (event.pointerType !== 'touch') releasePointer();
  });
  window.addEventListener('pointerout', (event) => {
    if (event.pointerType !== 'touch' && !event.relatedTarget) releasePointer();
  });
  window.addEventListener('blur', releasePointer);

  /* ------------------------------------------------------------------ *
   *  Lifecycle
   * ------------------------------------------------------------------ */
  scene.resize();
  drawStill();
  document.documentElement.classList.add('is-ready');

  if (!reduceMotion) loop.start();

  if ('ResizeObserver' in window) {
    const observer = new ResizeObserver(handleResize);
    observer.observe(stage);
  }
  window.addEventListener('resize', handleResize, { passive: true });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      loop.stop();
    } else if (reduceMotion) {
      drawStill();
    } else {
      loop.start();
    }
  });

  const handleMotionPreference = (event) => {
    const nextReduced = event.matches;
    if (nextReduced === reduceMotion) return;
    reduceMotion = nextReduced;

    if (reduceMotion) {
      loop.stop();
      touchActive = false;
      scene.setPointer(0, 0, false);
      /* Both clocks freeze where they are; ambient phase is preserved. */
      drawStill();
    } else {
      /* Story resumes inside the final hold; ambient keeps its frozen phase. */
      timeline.resumeFromStill();
      if (!document.hidden) loop.start();
    }
  };

  if (typeof motionPreference.addEventListener === 'function') {
    motionPreference.addEventListener('change', handleMotionPreference);
  } else {
    motionPreference.addListener(handleMotionPreference);
  }
}

bootstrap();
