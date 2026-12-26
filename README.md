# CrystalBloom

A dependency-free, real-time visual experience built with HTML, CSS, Canvas, and vanilla JavaScript.

## Current milestone

**Milestone 6 — Floating crystal shards**

- Clean hand-off from Milestone 5: the awakening unfolds as before, the 11-second landscape completes at `20.6s`, then the meadow and crystal bloom dissolve back into the deep particle-filled cosmos
- Two translucent icy-blue crystal forms — a large, asymmetric faceted crystal with wing shards and a smaller softer companion — emerge from converging star-dust, each with a glowing warm amber/peach core
- Real 3D hexagonal antiprism geometry projected to Canvas 2D: back-face depth, illuminated icy facets and edges, interior refraction slivers, vertex glints, soft cool/warm halos and a gently pulsing ember seed
- Six-arm snowflakes, star sparkles and dust orbit both crystals with depth-sorted front/back passes; both crystals bob, tilt and turn slowly with pointer/touch parallax
- Timeline (`SHARDS` in `js/scene/crystal-shards.js`): landscape complete `20.6s` → return to cosmos `20.95s–23.15s` → star-dust condense `21.45s–23.65s` → large crystal emerging by `23.65s`, companion by `24.0s` → floating settle `24.85s` → formation hand-off `27.0s`
- `createCrystalShards()` exposes `resize`, `drawBack`, `drawFront`, `evaluate(time)`, `getState(time)`, `getAnchors()`, `getAnchor(id)` and `getHandoff(time)` for the future crystal formation sequence
- Reduced motion settles on a still floating-crystal composition (deep space, network, both crystals and their orbiters, no motion); the previous Milestones 1–5 behavior is unchanged before `20.6s`
- Built on the Milestones 1–5 foundation: cosmic sky, geometric network, particle flower awakening, crystal bloom, aurora landscape, mountain ranges, glowing flower field and drifting mist all remain

## Run locally

The project uses native ES modules, so serve it over HTTP rather than opening `index.html` directly.

```bash
python -m http.server 4173 --bind 127.0.0.1
```

Then open `http://127.0.0.1:4173/`.

`python -m http.server` sends no cache headers, so Chrome may re-use previously cached ES modules. Module URLs are versioned with `?v=6`; bump that suffix in `index.html` and the relative `import` paths whenever module files change, and reload once after updating.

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
        ├── crystal-shards.js
        ├── field.js
        ├── flower-field.js
        ├── flower.js
        ├── meteors.js
        ├── mountains.js
        ├── nebula.js
        ├── network.js
        ├── palette.js
        ├── particles.js
        └── sprites.js
```
