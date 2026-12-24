# CrystalBloom

A dependency-free, real-time visual experience built with HTML, CSS, Canvas, and vanilla JavaScript.

## Current milestone

**Milestone 4 — Magical landscape transformation**

- Smooth cinematic transition from the cosmic scene (brief hold, then staggered layer transitions; existing sky, particles, geometry and meteors fade into subtle support layers)
- Layered flowing aurora ribbons in cyan, icy blue, violet and turquoise with soft additive glow, sky wash and slow organic drift
- Five parallax mountain ranges with atmospheric blue/indigo/violet gradients, lit flanks, aurora colour bleed, valley haze and independent parallax
- Baked rolling meadow with a luminous glowing flower field: back blossoms rooted on the crest and larger foreground framing blossoms, all swaying, pulsing and leaning toward the pointer
- Drifting valley and ground mist, ambient light wash, rising luminous motes and soft foreground bokeh that swirl toward the pointer
- Crystal bloom remains the focal point and is drawn between the back meadow and foreground blossoms
- Responsive layouts, pointer + touch interaction, reduced-motion settled still, and visibility-aware animation pausing

## Run locally

The project uses native ES modules, so serve it over HTTP rather than opening `index.html` directly.

```bash
python -m http.server 4173 --bind 127.0.0.1
```

Then open `http://127.0.0.1:4173/`.

`python -m http.server` sends no cache headers, so Chrome may re-use previously cached ES modules. Module URLs are versioned with `?v=4`; bump that suffix in `index.html` and the relative `import` paths whenever module files change, and reload once after updating.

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
        ├── backdrop.js
        ├── cosmic-scene.js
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
