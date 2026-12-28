# CrystalBloom

A dependency-free, real-time visual experience built with HTML, CSS, Canvas, and vanilla JavaScript.

## Current milestone

**Milestone 9 — Seamless cinematic loop & final optimization**

- The 48-second loop holds the completed final scene from `38.8s–42.0s`, plays the Starlight Return from `42.0s–48.0s`, then meets the opening at the `48.0s → 0.0s` seam
- `js/scene/loop-timeline.js` owns independent story and ambient clocks: the story clock carries the Milestones 1–8 timeline and wraps every cycle, while the ambient clock never wraps and drives the backdrop, nebula, particle field, network motion/pulses and autonomous sky drift
- Ambient time starts at `0` and equals story time during the first cycle, so the original opening and all Milestones 1–8 timings/visuals are preserved; pausing and hidden tabs never accumulate wall-clock catch-up
- The return fades independent layer presences across approved, overlapping windows (`42.2s–46.0s`) without rewinding milestone progress, lake, meadow or geometry values; cosmic recovery restores the opening sky, nebula, particle and meteor alpha values while the world layers reach exact zero before the pure-cosmic `46.0s–48.0s` seam
- Meteors (`js/scene/meteors.js`) use deterministic seeded schedules per loop cycle (`scheduleFor(cycleIndex)`), normalized to the viewport; `draw` is pure, resize never reschedules, spacing stays `8–16s`, duration `0.8–1.15s`, first event `3.8–7.2s`, and all meteors finish before the `44.0s` quiet zone
- Reduced motion freezes both clocks at their current ambient phase and shows the settled still with that preserved sky; on initial load it starts at phase `0`, draws the still and never starts the loop; disabling reduced motion resumes ambient from the same phase and restarts the story clock at `40.5s` (final hold), continuing through the return into the next opening; toggling while hidden delays playback until visible
- Performance pass skips zero/negligible presence layers, resolves formation/lake state once per frame, skips crystal handoff/pose math and expired lake release effects, caches resize-invariant gradients, and reuses the `glints` scratch buffer without changing pixel/DPR budgets or quality counts
- Milestones 1–8 remain intact: cosmic sky, geometry network, particle awakening, crystal bloom, aurora landscape, flower meadow, crystal shards, formation pulse/cracked ground, grand bloom and magical lake
- `createMagicalLake()` exposes `resize`, `evaluate(time, reduceMotion, presence)`, `drawBack` and `drawFront`; the lake base is baked once per resize at a capped pixel budget, leaving only the reveal front, shimmer, ripples, glints, fireflies and release effects animating

## Run locally

The project uses native ES modules, so serve it over HTTP rather than opening `index.html` directly.

```bash
python -m http.server 4173 --bind 127.0.0.1
```

Then open `http://127.0.0.1:4173/`.

`python -m http.server` sends no cache headers, so Chrome may re-use previously cached ES modules. Module URLs are versioned with `?v=9`; bump that suffix in `index.html` and the relative `import` paths whenever module files change, and reload once after updating.

## Structure

```text
CrystalBloom/
├── index.html
├── assets/
│   ├── favicon.svg
│   └── grain.svg
├── css/
│   ├── reset.css
│   └── main.css
└── js/
    ├── main.js
    ├── core/
    │   ├── loop.js
    │   └── random.js
    └── scene/
        ├── atmosphere.js
        ├── aurora.js
        ├── awakening.js
        ├── backdrop.js
        ├── cosmic-scene.js
        ├── crystal-formation.js
        ├── crystal-shards.js
        ├── field.js
        ├── flower-field.js
        ├── flower.js
        ├── loop-timeline.js
        ├── magical-lake.js
        ├── meteors.js
        ├── mountains.js
        ├── nebula.js
        ├── network.js
        ├── palette.js
        ├── particles.js
        └── sprites.js
```
