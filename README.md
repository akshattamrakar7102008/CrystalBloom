# CrystalBloom

CrystalBloom is a dependency-free, real-time visual and audio experience built with HTML, CSS, Canvas and vanilla JavaScript ES modules. A seamless 48-second, six-scene cinematic loop carries a crystal bloom from a cosmic sky through formation, Grand Bloom, a magical lake and a starlight return.

It runs entirely in the browser: there is no build step, package manager, framework, paid API, external service or runtime network request. Audio analysis, music playback, lyrics, captions, visual customization and accessibility features are all local.

## Key links

- Application entry: [`index.html`](index.html)
- Main module: [`js/main.js`](js/main.js)
- Live site: <https://akshattamrakar7102008.github.io/CrystalBloom/>
- Tests: [`tests/`](tests/)
- Browser verification: [`tools/browser-verify.mjs`](tools/browser-verify.mjs)
- Soundtrack integrity report: [`tools/soundtrack_report.json`](tools/soundtrack_report.json)
- Local launch URL: `http://127.0.0.1:4173/`

## Features and capabilities

- **Six-scene timeline**: Cosmic Awakening, Floating Crystal Shards, Crystal Formation, Grand Bloom, Magical Lake and Starlight Return, with a seamless 48-second loop and independent story/ambient clocks.
- **Music**: three original 48-second soundtracks (**Cosmic Awakening**, **Crystal Dreams** and **Celestial Bloom**), local MP3 selection, play/pause, mute, volume, track replacement and removal. Files never leave the browser.
- **Arrangements and segments**: Auto, Cinematic Fit, Cinematic Natural and Continuous modes; custom MP3s support a decoded waveform, loop-segment start/end controls, preview, apply and reset.
- **Lyrics and captions**: original built-in poetic text plus local `.lrc` and `.txt` import, split cinematic captions, a polite live caption region and a manual timestamp editor with stamp/nudge controls.
- **Visual settings**: a top-left **Visual settings** toggle opens a dedicated floating glass surface with four presets (Cosmic Dream, Crystal Paradise, Frozen Aurora, Celestial Night), 16 live sliders across Environment, Flower & crystal, Particles and Advanced effects, plus save custom, restore saved and reset-to-defaults actions.
- **Audio-reactive visuals**: on/off toggle, Subtle/Balanced/Expressive presets and 0-100% intensity driven by the active music source. Visual and reactive settings use independent `localStorage` keys (`crystalbloom.visualSettings.v1` and `crystalbloom.audioReactive.v1`; saved custom visuals use `crystalbloom.visualSettings.custom.v1`).
- **Playback and interface**: timeline scrubbing, scene shortcuts, 0.5x/1x/1.5x/2x speeds, fullscreen with immersive fallback, hide/restore interface, reduced-motion support, responsive touch targets, safe-area support and keyboard/ARIA controls.
- **Performance**: adaptive canvas density/DPR and tiered audio-analysis quality, selective sprite pre-baking, coalesced live slider previews, and no autoplay or external dependencies.

## Quick start

Serve the project over HTTP so native ES modules and audio loading work correctly:

```bash
python -m http.server 4173 --bind 127.0.0.1
```

Open `http://127.0.0.1:4173/` in a modern Chromium-based browser. There is nothing to install or build for the application itself.

`python -m http.server` sends no cache headers, so a browser may reuse cached ES modules. Every relative import in `js/` carries an explicit `?v=N` suffix; `tests/stage8.test.mjs` checks the versioned module graph, local assets and reachability from `js/main.js`.

## Deployment

The expected GitHub Pages URL is <https://akshattamrakar7102008.github.io/CrystalBloom/>.

`.github/workflows/pages.yml` publishes the site on pushes to `main` and manual dispatches. It stages only `index.html`, `css/`, `js/` and `assets/` — leaving tests, tools, reports and repository metadata out of the published artifact — and deploys that artifact with GitHub Pages. No build step or dependency installation is required. To enable deployment once, set the GitHub repository's **Settings → Pages → Build and deployment → Source** to **GitHub Actions**. All application paths are relative, so the site works under the `/CrystalBloom/` subpath.

## Controls and interaction

- **Dock**: the floating glass dock holds three primary controls — **Scenes**, **Playback speed** and **View**. Each opens its compact section of the bottom panel; selecting the active control again closes it.
- **Scenes and playback speed**: Scenes opens transport (Restart, Previous scene, Play/Pause, Next scene), the timeline and the six scene buttons; Playback speed opens the 0.5x/1x/1.5x/2x speed selector and shows the current speed on its trigger.
- **View**: toggle captions with the Captions button or the `C` key (ignored while typing), enter/exit fullscreen, or hide the interface and restore it with the Restore button or `Escape`.
- **Visual settings surface**: open the top-left **Visual settings** toggle to choose a preset or adjust sliders; closing the surface returns focus to its toggle.
- **Panel**: toggle audio reactivity and pick a reactive preset/intensity, select a soundtrack or choose a local MP3, switch arrangements, edit loop segments and manage lyrics.
- **Keyboard**: Tab/Shift+Tab moves through controls with visible focus rings; Enter/Space activate buttons and toggles; sliders and timeline support arrow keys; lyrics timestamps support Enter, ArrowUp/ArrowDown (Shift steps by 1 s). Closing the bottom panel (button or `Escape`) returns focus to the trigger for its active Scenes, Playback speed or View mode.
- **Reduced motion**: when `prefers-reduced-motion` is active, the loop is shown as a settled still with motion/transport/reactive controls disabled and explained; stored settings are preserved.

## Project architecture and folder structure

```text
CrystalBloom/
├── .github/workflows/      GitHub Pages static deployment workflow
├── index.html              Application shell and entry point
├── assets/                 Favicon, grain texture and three original MP3s
├── css/                    reset.css, main.css and controls.css
├── js/
│   ├── main.js             Lifecycle, resize, pointer, visibility and wiring
│   ├── core/               Loop and deterministic random helpers
│   ├── audio/              Music engine, playback plans, analysis, lyrics,
│   │                       waveform, reactive settings and soundtracks
│   ├── scene/              Canvas layers, palette/field helpers, timeline,
│   │                       sprite cache/baking and visual settings
│   └── ui/                 Cinematic controls and scene definitions
├── tests/                  Unit contracts for stages 1 and 3-15; artifacts
│                           are generated under tests/artifacts/
├── tools/                  Browser verification, performance/equivalence
│                           tools and soundtrack generator/report
├── AGENTS.md               Repository contributor/agent conventions
├── .gitignore              Local/generated output exclusions
└── README.md
```

`js/main.js` boots `js/scene/cosmic-scene.js`, `js/scene/loop-timeline.js`, `js/ui/controls.js` and `js/audio/music-engine.js`. Scene layers read shared palette/field/quality settings and visual render parameters; audio settings and visual settings remain independent. `tests/stage8.test.mjs` guards the module graph and local asset references.

## Development requirements and dependencies

- **Application runtime**: a modern browser with Canvas, ES modules and Web Audio support. No npm packages, build tools or third-party runtime libraries are required.
- **Unit and browser tests**: Node.js 24 (uses built-in `fetch`, `WebSocket` and `node:test`) plus an installed Chrome or Edge for browser verification. Set `CHROME_PATH` if the browser is not in a standard location.
- **Optional soundtrack generation**: Python 3.10+, `numpy` and `imageio_ffmpeg` (for its bundled ffmpeg encoder). These are development-time tools only.

## Unit and browser testing

Run the complete unit suite with Node's built-in test runner:

```bash
node --test tests/*.test.mjs
```

Run one focused suite, for example the module graph, assets and accessibility contracts:

```bash
node --test tests/stage8.test.mjs
```

Run the real-browser verification suite (serves the project locally, drives Chrome/Edge through the DevTools Protocol, tests the bundled MP3s and writes screenshots/report under `tests/artifacts/`):

```bash
node tools/browser-verify.mjs
```

If the browser is not auto-detected, set `CHROME_PATH` first. For example in PowerShell:

```powershell
$env:CHROME_PATH = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
node tools/browser-verify.mjs
```

Browser artifacts (`tests/artifacts/`) are generated locally and ignored by Git. The latest run writes `tests/artifacts/browser-report.json`.

## Performance testing

Performance tools also require Node.js 24 and an installed browser (honouring `CHROME_PATH`). They write local JSON results under `reports/`, which is ignored by Git:

```bash
node tools/perf-benchmark.mjs my-label
node tools/perf-settings.mjs my-label
node tools/perf-capture.mjs my-label
node tools/perf-probe.mjs
```

- `perf-benchmark.mjs <label>` measures sustained frame cadence for all four visual presets and isolation configurations; writes `reports/perf-<label>.json`.
- `perf-settings.mjs <label>` measures preset switching, slider sweeps, rapid input, save/restore/reset costs; writes `reports/perf-settings-<label>.json`.
- `perf-capture.mjs <label>` compares per-operation and pre-baked rendering at frozen story times using documented pixel tolerances; writes `reports/perf-capture-<label>.json`.
- `perf-probe.mjs` measures engine filter semantics across composite modes, alphas and scales.

Use `?sceneBake=0` to disable sprite pre-baking for debugging.

## Soundtrack regeneration

The three built-in soundtracks live in `assets/music/`. They can be re-rendered or checked with the development-time Python tool:

```bash
python -m pip install numpy imageio_ffmpeg
python tools/render_soundtracks.py --check
python tools/render_soundtracks.py --track all --report tools/soundtrack_report.json
```

`--track` accepts `a`, `b`, `c` or `all`; `--out <dir>` overrides the output directory. `render_soundtracks.py --check` analyses the existing MP3s without re-encoding; the generated report records duration, peak/RMS levels, clipping, seam continuity and spectral checks. Keep the checked report at `tools/soundtrack_report.json`.

## Milestone history

- **M1-M10 / Stage 1-5 foundations, Stage 6 lyrics, Stage 7 audio reactivity, Stage 8 integration**: six-scene loop and timeline clocks, Canvas visual layers, built-in soundtracks and custom MP3 playback, arrangements and segment editor, waveform, lyrics/captions and poetic text, audio-reactive visuals, responsive accessibility, focus management and performance foundations.
- **M11**: visual customization schema, four presets, custom slider panel, saved custom configuration and independent persistence.
- **M12-A**: selective sprite/filter pre-baking and coalesced live slider previews with visual-equivalence checks.
- **M12-B**: responsive composition, safe-area styling, touch targets, orientation/resize coalescing and mobile verification.
- **M12-C**: accessibility/contrast fixes, focus return, production hygiene, storage-failure/corrupt-storage coverage, asset-request monitoring and final review corrections.
- **M13-A**: dedicated top-left Visual settings toggle and floating glass surface, preserving visual hooks, persistence, Escape/focus handling and hide-interface integration. The floating surface clears the central bloom on every viewport (compact scrollable top strip on portrait screens), contains its own overscroll, and reflows landscape captions into the right column while open; portrait captions are hidden only while the panel is open and return when it closes.
- **M13-B**: dedicated top-right Music & Audio Reactive toggle and floating glass surface mirroring the M13-A surface. The complete reactive and Music interfaces moved out of the bottom dock into the scrollable top-right panel, keeping every audio hook, arrangement, waveform/segment editor, lyrics editor, persistence key and playback state intact. Audio Reactive sits above Music inside the panel; landscape captions reflow left and clear both the panel and bloom while open, portrait captions hide only while open, all three surfaces remain mutually exclusive, and hide-interface/Escape/focus restoration cover the new shell.
- **M13-C**: the bottom-center dock is a minimal floating glass pill with exactly three primary controls: Scenes, Playback speed and View. Secondary controls live in matching compact panel modes; the Playback speed trigger mirrors the current speed, each mode toggles directly, and focus/Escape return to the active trigger. All features, selectors, persistence, transport, timeline, captions, fullscreen, hide-interface, keyboard/ARIA, reduced-motion and responsive/touch behaviours remain intact.
- **M13-D**: final responsive polish and accessibility pass. Coarse-pointer touch targets are enforced at `44×44px` minimum across the dock, speed selector, visual/music action chips and every lyric editor `Stamp`/nudge control on all six verified viewports, with clean wrapping and no panel/root overflow. Completed with full unit and browser regression verification covering M1–M13 functionality, audio continuity and performance.
