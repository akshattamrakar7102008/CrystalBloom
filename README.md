# CrystalBloom

A dependency-free, real-time visual experience built with HTML, CSS, Canvas, and vanilla JavaScript.

## Current milestone

**Milestone 1 — Cosmic foundation**

- Layered deep-space backdrop with indigo nebula haze and star-cloud composition
- Thousands of baked star-dust points plus live drifting, twinkling particles
- Hero stars with soft halos, crystal sparkles, and occasional meteors
- Subtle pointer parallax and ambient motion
- Responsive on phones, tablets, and desktops, with a reserved luminous stage for the crystal bloom
- Reduced-motion support and visibility-aware animation pausing

Milestone 2 (the crystal flower) starts only after Milestone 1 approval.

## Run locally

The project uses native ES modules, so serve it over HTTP rather than opening `index.html` directly.

```bash
python -m http.server 4173 --bind 127.0.0.1
```

Then open `http://127.0.0.1:4173/`.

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
        ├── backdrop.js
        ├── cosmic-scene.js
        ├── field.js
        ├── meteors.js
        ├── palette.js
        ├── particles.js
        └── sprites.js
```
