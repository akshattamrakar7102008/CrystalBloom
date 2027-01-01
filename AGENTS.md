# CrystalBloom — Agent Instructions

## Project
Dependency-free static web experience: HTML, CSS, Canvas and vanilla ES modules. No build step, package manager, framework, paid API, external service or runtime network request. Node 24 is used only for tests and local verification.

## Architecture & entry points
- `index.html` loads `css/reset.css`, `css/main.css`, `css/controls.css?v=N` and `js/main.js?v=N`.
- `js/main.js` boots `scene/cosmic-scene.js`, `scene/loop-timeline.js`, `ui/controls.js?v=N` and `audio/music-engine.js`; it owns resize, pointer, visibility, reduced-motion and lifecycle wiring.
- `js/scene/` holds Canvas layers and pure helpers (`palette.js`, `field.js`, `loop-timeline.js`, `visual-settings.js`, `sprites.js`, `sprite-bake.js`). `js/audio/` holds playback, analysis, lyrics and settings helpers. `js/ui/` owns the cinematic dock/panel.
- Reuse existing systems instead of duplicating them: `palette.js` colours, `field.js` quality/DPR presets, `reactive-settings.js` normalize/load/save/preset pattern, `loop-timeline.js` clocks, `music-engine.js`/`audio-analysis.js`, `controls.js` panel patterns, and `tools/browser-verify.mjs` CDP helpers/server/fixtures/metrics.

## Invariants — never regress
- The 48-second six-scene loop, its landmark timings, ambient/story clocks and seamless return are fixed.
- Preserve the approved Grand Bloom crystalline appearance, palette and exposure. Neutral defaults must reproduce the M10 look; verify with existing bloom metrics after visual changes.
- Preserve M10 audio and interaction: three built-in soundtracks, local MP3 upload, Auto/Fit/Natural/Continuous arrangements, segment waveform/preview/apply, LRC/TXT lyrics, poetic text, captions, reactive presets/intensity and their `localStorage` key, timeline controls, speed, fullscreen/hide, reduced motion, keyboard/ARIA and responsive/touch-target behaviour.
- Keep audio-reactive and visual settings independent: `crystalbloom.audioReactive.v1` vs `crystalbloom.visualSettings.v1`. Never overwrite or clear the other key.
- No autoplay, no uploads, no network calls, no third-party dependencies.

## Versioned imports & cache busting
- Every relative import in `js/` uses an explicit `?v=N` suffix. After editing a module, bump its suffix everywhere it is imported, and bump `js/main.js` in `index.html` plus `MAIN_MODULE` in `tools/browser-verify.mjs`; update any tests/docs that assert the old version.
- Every module under `js/` must be reachable from `js/main.js`. Run `node --test tests/stage8.test.mjs` after adding or rewiring modules.

## Efficient workflow
- Inspect narrowly: use `grep`/targeted `read` offsets and `git diff`; avoid reading multi-thousand-line files whole unless required.
- Work in one coordinated batch at a time within an approved scope. Reuse existing helpers; do not refactor unrelated code or duplicate infrastructure.
- During a batch run only the relevant test file(s), e.g. `node --test tests/stage9.test.mjs`; run the full unit suite `node --test tests/*.test.mjs` at batch/milestone checkpoints.
- Run `node tools/browser-verify.mjs` only when browser integration changes or at milestone completion; it is a full ~2-minute suite that rewrites artifacts. `tests/artifacts/` is untracked: never commit, delete or overwrite it casually.
- Keep the project root clean: generated logs, session reports and investigation archives belong in `reports/` (gitignored), never in the root or source directories.
- Change docs once per milestone/batch, minimally; report what changed, tests run, unresolved risks, then stop and wait for approval before the next batch.

## Git safety
- Never run `git reset`, `git clean`, `git checkout`, `git restore`, rebase, amend, force-push or history rewrites.
- Before commits inspect `git status`, current branch, staged diff/stat/check. Commit or push only when explicitly requested; never commit `tests/artifacts/`.
