# CrystalBloom

A dependency-free, real-time visual experience built with HTML, CSS, Canvas, and vanilla JavaScript.

## Current milestone

**Milestone 7 — Crystal formation & ground cracking**

- Clean hand-off from Milestone 6 at `27.0s`: the two floating crystal clusters draw together from their live settled positions, the companion arcs, spins and is absorbed, and the primary crystal folds into the bloom's heart with a controlled icy-blue and warm internal pulse
- The approved crystal flower forms from the merged crystals while a radial spray of translucent shards, frost flakes, spokes and sparkles scatters outward around the budding bloom
- Beneath it, a dark reflective crystalline ground fades in with a perspective facet mosaic, soft reflected light and drifting sheen bands
- Branching geometric cracks are a real Voronoi tessellation revealed by an expanding wavefront from the bloom heart, with bright icy seams, snowflake-like Y-fork tips and glints that settle into a quiet blue-grey web with slow travelling light
- Timeline (`FORMATION` in `js/scene/crystal-formation.js`): hand-off `27.0s` → clusters converge `29.15s` → luminous pulse `29.28s` → ground fade-in `29.32s–30.67s` → cracks spread `29.3s–31.65s` → flower blooms `29.45s–31.7s` → settled `32.1s`
- `createCrystalFormation(shards)` exposes `resize`, `evaluate(time, reduceMotion)`, `drawGround`, `drawBack` and `drawFront`; the settled ground and seam web are cached offscreen, leaving only the ripple, glints, motes and flower animating once settled
- Reduced motion settles on the finished crystal flower with its quiet cracked ground and ambient motes (no floating crystals or animation); the Milestones 1–6 behavior is unchanged before `27.0s`
- Built on the Milestones 1–6 foundation: cosmic sky, geometric network, particle flower awakening, crystal bloom, aurora landscape, mountain ranges, glowing flower field, drifting mist and floating crystal shards all remain

## Run locally

The project uses native ES modules, so serve it over HTTP rather than opening `index.html` directly.

```bash
python -m http.server 4173 --bind 127.0.0.1
```

Then open `http://127.0.0.1:4173/`.

`python -m http.server` sends no cache headers, so Chrome may re-use previously cached ES modules. Module URLs are versioned with `?v=7`; bump that suffix in `index.html` and the relative `import` paths whenever module files change, and reload once after updating.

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
        ├── meteors.js
        ├── mountains.js
        ├── nebula.js
        ├── network.js
        ├── palette.js
        ├── particles.js
        └── sprites.js
```
