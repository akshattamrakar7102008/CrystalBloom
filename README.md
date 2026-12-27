# CrystalBloom

A dependency-free, real-time visual experience built with HTML, CSS, Canvas, and vanilla JavaScript.

## Current milestone

**Milestone 8 — Grand bloom & magical lake transformation**

- Clean hand-off from Milestone 7 at `32.45s` (after the crystal formation settles at `32.1s`): luminous motes gather around the crystal flower while a restrained warm-rose-cyan aura builds to the grand bloom
- Timeline (`MAGICAL` in `js/scene/magical-lake.js`): gathering `32.45s–34.0s` → energy release pulse `34.4s` → lake transformation `34.5s–37.6s` → landscape reveal `34.95s–38.2s` → settled final scene `38.8s`
- The release adds a brief flare, thin expanding rings, a scatter of icy/warm sparks and ambient fireflies; the petals remain the main focus throughout
- An expanding elliptical wavefront turns the Milestone 7 cracked crystalline ground into a magical reflective lake with deep indigo water, reflected aurora curtains, a flower-light path, mirrored bloom reflection, soft light shimmer and gently fading ripple crests
- The Milestone 4 landscape is re-integrated around the lake through M8 progress: aurora sky wash and ribbons, all five mountain ranges, ambient light, valley mist, glowing shore blossoms rooted along a low lake bank and foreground framing blossoms
- `createMagicalLake()` exposes `resize`, `evaluate(time, reduceMotion)`, `drawBack` and `drawFront`; the lake base is baked once per resize at a capped pixel budget, leaving only the reveal front, shimmer, ripples, glints, fireflies and release effects animating
- `flower-field.js` keeps its original M4 meadow path and adds an optional low lake-bank mode for the final shore blossoms
- Reduced motion settles straight on the finished still magical lake landscape (flower, lake, aurora, mountains, mist, shore blossoms and static fireflies); hidden-tab pause/resume, pointer/touch steering and responsive quality scaling continue to work
- Built on the Milestones 1–7 foundation: cosmic sky, geometry network, particle awakening, crystal bloom, aurora landscape, glowing flower field, floating crystal shards, convergence pulse and cracked ground all remain

## Run locally

The project uses native ES modules, so serve it over HTTP rather than opening `index.html` directly.

```bash
python -m http.server 4173 --bind 127.0.0.1
```

Then open `http://127.0.0.1:4173/`.

`python -m http.server` sends no cache headers, so Chrome may re-use previously cached ES modules. Module URLs are versioned with `?v=8`; bump that suffix in `index.html` and the relative `import` paths whenever module files change, and reload once after updating.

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
        ├── magical-lake.js
        ├── meteors.js
        ├── mountains.js
        ├── nebula.js
        ├── network.js
        ├── palette.js
        ├── particles.js
        └── sprites.js
```
