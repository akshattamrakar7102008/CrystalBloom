import { createLoop } from './core/loop.js';
import { createCosmicScene } from './scene/cosmic-scene.js';

function bootstrap() {
  const canvas = document.querySelector('#cosmos-canvas');
  const stage = document.querySelector('[data-cosmos]');
  if (!canvas || !stage) return;

  const scene = createCosmicScene(canvas);
  if (!scene) return;

  const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reduceMotion = motionPreference.matches;
  let elapsed = 0;
  let resizeQueued = false;

  const loop = createLoop((time, dt) => {
    elapsed = time;
    scene.render(time, dt, reduceMotion);
  });

  function drawStill() {
    scene.render(elapsed, 0, reduceMotion);
  }

  function handleResize() {
    if (resizeQueued) return;
    resizeQueued = true;

    requestAnimationFrame(() => {
      resizeQueued = false;
      if (scene.resize()) drawStill();
    });
  }

  scene.resize();
  drawStill();
  document.documentElement.classList.add('is-ready');

  if (!reduceMotion) loop.start();

  if ('ResizeObserver' in window) {
    const observer = new ResizeObserver(handleResize);
    observer.observe(stage);
  }
  window.addEventListener('resize', handleResize, { passive: true });

  window.addEventListener(
    'pointermove',
    (event) => {
      if (reduceMotion || event.pointerType === 'touch') return;
      const nx = (event.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      const ny = (event.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
      scene.setPointer(nx, ny);
    },
    { passive: true },
  );

  const releasePointer = () => scene.setPointer(0, 0);
  document.documentElement.addEventListener('pointerleave', releasePointer);
  window.addEventListener('pointerout', (event) => {
    if (!event.relatedTarget) releasePointer();
  });
  window.addEventListener('blur', releasePointer);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) loop.stop();
    else if (!reduceMotion) loop.start();
  });

  const handleMotionPreference = (event) => {
    reduceMotion = event.matches;

    if (reduceMotion) {
      loop.stop();
      scene.setPointer(0, 0);
      drawStill();
    } else if (!document.hidden) {
      loop.start();
    }
  };

  if (typeof motionPreference.addEventListener === 'function') {
    motionPreference.addEventListener('change', handleMotionPreference);
  } else {
    motionPreference.addListener(handleMotionPreference);
  }
}

bootstrap();
