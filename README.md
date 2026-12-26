# CrystalBloom

A dependency-free, real-time visual experience built with HTML, CSS, Canvas, and vanilla JavaScript.

## Current milestone

**Milestone 5 — Particle flower awakening**

- Cinematic opening: a luminous star-dust field gathers, swirls and condenses into an unmistakable eight-petal crystal-flower silhouette (two interleaved whorls, bright petal rims, veins, snowflake anchors on tips and shoulders, a warm heart)
- The star-dust silhouette folds inward into a faceted crystal bud ringed by orbiting snowflakes, then dissolves as the petals unfurl
- The crystal bloom reveals progressively: petals open ring by ring and curl outward, the warm core and aura ignite, and the dusty geometry network fades in around the flower before the landscape arrives
- Timeline (`AWAKENING` in `js/scene/awakening.js`): gather `0.55s` → silhouette `2.95s` → fold `3.72s` → bud `4.95s` → bloom `5.35s–8.7s` → release fade `8.35s` → landscape hand-off `9.6s`
- The Milestone 4 transformation now starts from that hand-off (`TRANSITION_DELAY = AWAKENING.landscapeStart`) and runs unchanged for 11 seconds; awakening particles are fully faded before the landscape begins
- `evaluate(time)`, `getState(time)` and `getAnchor()` provide the hand-off contract for a future floating-crystal scene
- Responsive layouts (desktop, tablet, mobile), pointer + touch interaction, reduced-motion settled still (the full Milestone 4 landscape with no awakening particles), and visibility-aware animation pausing
- Built on the Milestones 1–4 foundation: cosmic sky, aurora landscape, mountain ranges, glowing flower field, drifting mist, crystal bloom and geometric network all remain

## Run locally

The project uses native ES modules, so serve it over HTTP rather than opening `index.html` directly.

```bash
python -m http.server 4173 --bind 127.0.0.1
```

Then open `http://127.0.0.1:4173/`.

`python -m http.server` sends no cache headers, so Chrome may re-use previously cached ES modules. Module URLs are versioned with `?v=5`; bump that suffix in `index.html` and the relative `import` paths whenever module files change, and reload once after updating.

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
