import { createLoop } from './core/loop.js?v=10';
import { clamp } from './core/random.js?v=9';
import { createCosmicScene } from './scene/cosmic-scene.js?v=15';
import { createLoopTimeline } from './scene/loop-timeline.js?v=13';
import { createCinematicInterface } from './ui/controls.js?v=21';
import { createMusicEngine } from './audio/music-engine.js?v=19';

/* Clock, quality and local-music controls for the M10 interface stages. */
export let controls = null;
export let music = null;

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
  let interfaceApi = null;

  /* Stage 7: the scene reads the engine's live analysis state and the
     interface's persisted reactive settings; both are refreshed in place, so
     the render loop stays allocation-free. */
  function syncAudioAnalysisQuality() {
    if (music && typeof music.setAnalysisQuality === 'function') {
      music.setAnalysisQuality(scene.getQualityTier());
    }
  }

  function syncAudioReactive() {
    if (!music) return;
    const settings =
      interfaceApi && typeof interfaceApi.getAudioReactiveSettings === 'function'
        ? interfaceApi.getAudioReactiveSettings()
        : null;
    scene.setAudioReactive(music.getAnalysis(), settings);
  }

  const loop = createLoop((_time, dt) => {
    const clock = timeline.advance(dt);
    syncAudioReactive();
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
    syncAudioReactive();
    scene.render(
      clock.storyTime,
      0,
      reduceMotion,
      clock.ambientTime,
      clock.cycleIndex,
    );
  }

  function syncPlayback() {
    const clock = timeline.snapshot();
    if (!document.hidden && !reduceMotion && !clock.paused) {
      loop.start();
    } else {
      loop.stop();
    }
  }

  controls = {
    pause() {
      const clock = timeline.pause();
      loop.stop();
      drawStill();
      return clock;
    },

    resume() {
      const clock = timeline.resume();
      syncPlayback();
      return clock;
    },

    seek(time) {
      const clock = timeline.seek(time);
      if (!loop.isRunning()) drawStill();
      return clock;
    },

    setSpeed(speed) {
      return timeline.setSpeed(speed);
    },

    setQuality(mode) {
      const changed = scene.setQuality(mode);
      syncAudioAnalysisQuality();
      if (changed && !loop.isRunning()) drawStill();
      return scene.getQuality();
    },

    snapshot() {
      return timeline.snapshot();
    },
  };

  function handleResize() {
    if (resizeQueued) return;
    resizeQueued = true;

    requestAnimationFrame(() => {
      resizeQueued = false;
      if (scene.resize()) {
        syncAudioAnalysisQuality();
        drawStill();
      }
    });
  }

  function pointerToScene(event) {
    const nx = (event.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    const ny = (event.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
    return [nx, ny];
  }

  function isInterfaceTarget(target) {
    return target instanceof Element && Boolean(target.closest('[data-crystal-ui]'));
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
      const requestOnGesture = (event) => {
        if (isInterfaceTarget(event.target)) return;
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
      if (isInterfaceTarget(event.target)) {
        releasePointer();
        return;
      }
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
      if (isInterfaceTarget(event.target)) {
        releasePointer();
        return;
      }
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
      if (isInterfaceTarget(event.target)) return;
      if (reduceMotion) return;
      touchActive = true;
      touchFromEvent(event);
    },
    { passive: true },
  );
  window.addEventListener(
    'touchmove',
    (event) => {
      if (isInterfaceTarget(event.target)) return;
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

  const cinemaRoot = document.querySelector('[data-cinema]');
  if (cinemaRoot) {
    const musicEngine = createMusicEngine();
    music = musicEngine;
    syncAudioAnalysisQuality();
    interfaceApi = createCinematicInterface({
      clock: controls,
      root: cinemaRoot,
      host: stage.closest('.experience') || document.documentElement,
      music: musicEngine,
      onAudioReactiveChange: () => {
        syncAudioReactive();
        if (!loop.isRunning()) drawStill();
      },
    });
    syncAudioReactive();
  }

  if (!reduceMotion) loop.start();

  if ('ResizeObserver' in window) {
    const observer = new ResizeObserver(handleResize);
    observer.observe(stage);
  }
  window.addEventListener('resize', handleResize, { passive: true });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      loop.stop();
    } else if (reduceMotion || timeline.snapshot().paused) {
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
      if (!document.hidden && !timeline.snapshot().paused) loop.start();
    }
  };

  if (typeof motionPreference.addEventListener === 'function') {
    motionPreference.addEventListener('change', handleMotionPreference);
  } else {
    motionPreference.addListener(handleMotionPreference);
  }
}

bootstrap();
