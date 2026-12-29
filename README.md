# CrystalBloom

A dependency-free, real-time visual experience built with HTML, CSS, Canvas, and vanilla JavaScript.

## Current milestone

**M10 Stage 8 — Final integration, accessibility, performance & regression**

- **End-to-end integration**: every feature from Stages 1–8 runs together in one experience: the 48 s six-scene timeline, three built-in soundtracks and local custom MP3s, Auto/Fit/Natural/Continuous arrangements, waveform decode, segment selection/preview/apply/reset, session stash/restore, LRC/TXT import, poetic text, timestamp editor, split captions and the Stage 7 audio-reactive environment. `tools/browser-verify.mjs` is a dependency-free real-browser suite (local HTTP server with Range support, installed Chrome/Edge driven over the DevTools Protocol, real bundled MP3s, real file-input uploads) that loads `js/main.js` and asserts state, canvas pixels, DOM geometry, accessibility attributes and Web Audio graph behaviour while capturing screenshots into `tests/artifacts/`
- **Accessibility**: one `h1`, landmarks and accessible names on every control, `type="button"` on all buttons, `aria-pressed` toggles, labelled range sliders with `aria-valuetext`, decorative SVGs hidden from assistive tech, a polite atomic live region for captions, visible `:focus-visible` rings, Escape closing the panel or restoring the interface, `inert` + focus handoff when the interface is concealed, 44 px minimum touch targets on compact layouts and no horizontal overflow. `prefers-reduced-motion` opens the final still, hides all motion, disables transport and reactive controls with visible explanations while preserving stored reactive settings, and stops music/analysis
- **Responsive**: verified at 1440×900, 1280×720, 1024×768, 768×1024, 390×844, 320×640 and a short 844×390 landscape; the dock and expandable panel stay inside the viewport, the panel scrolls internally, controls wrap cleanly and nothing overlaps or clips
- **Performance**: the render loop stays allocation-free in the analysis → profile → layer path; analysis cadence is tiered at high 20 Hz / medium 15.6 Hz / low 10 Hz (smaller FFT, wider bin stride, no time-domain pass at low); Auto follows the viewport budget (shortest side ≤ 480 px → low, ≤ 820 px → medium, desktop → high) while explicit High/Medium/Low override it. Headless Chrome profiling measured ~60 fps on desktop and mobile with no long main-thread tasks, a single `AudioContext`/`AnalyserNode`, and stable source counts across repeated loops, play/pause toggles, track switches, previews and removals
- **Grand Bloom refinement**: the crystal flower now uses deeper icy-blue ring palettes, clearer glass bodies, stronger internal facet folds and veins, a smaller golden-pink core and flare, and a warmer outer bloom aura; the lake keeps its outer energy glow while the central release wash is tempered. The browser proof measures all four bloom moments for white clipping, bright-pixel share, flower and centre luminance, icy-blue saturation, detail gradient and surrounding luminance, and also captures the peak bloom under Expressive audio reactivity so the refinement cannot regress into a washed-out centre
- **Regression coverage**: `tests/stage1.test.mjs`, `stage3.test.mjs`, `stage4.test.mjs`, `stage5.test.mjs`, `stage6.test.mjs`, `stage7.test.mjs` and `stage8.test.mjs` cover all prior milestones plus the module graph (every versioned import resolves, every module is reachable and no module has conflicting `?v=` suffixes), MP3 asset integrity, the reactive quality-tier matrix, arrangement bounds, loop/timeline continuity, lyric splitting, accessibility/responsive CSS contracts and the browser harness scenario matrix. Run `node --test tests/*.test.mjs` and `node tools/browser-verify.mjs` (details in `tests/artifacts/browser-report.json`)

**M10 Stage 7 — Audio-reactive environment (preserved)**

- **Analysis engine**: `js/audio/music-engine.js` lazily creates one shared `AudioContext` and one `AnalyserNode` on the first playback gesture, routes each media element through one `MediaElementAudioSourceNode`, settles analysis to exact zero on pause, mute, zero volume and hidden tabs, and disconnects/releases sources on preview stop, track replacement/removal and disposal. `js/audio/audio-analysis.js` is pure, allocation-free and band-mapped: bass 30–180 Hz, low-mid 180–520 Hz, mid 520–2200 Hz, high 2200–10000 Hz, loudness, intensity and transient pulses, with asymmetric attack/release smoothing, clamping and exact-zero settling when audio is paused, muted, at zero volume, in a hidden tab, unavailable or disposed. High/medium/low quality tiers update at 20/15.6/10 Hz with 1024/1024/512 FFT sizes and stride 1/2/3. The existing sync architecture is untouched — analysis simply follows whichever source is audibly playing
- **Visual mapping** (all layers keep their pre-Stage-7 baseline when analysis is idle or disabled): the crystal flower's glow and breathing follow bass, petals catch mid energy, facet highlights sparkle with highs and overall luminance with intensity; particles keep their density while brightness follows intensity, sparkles respond to highs and motion/energy to bass; the aurora gains intensity, brightness and colour energy; crystal shards receive facet illumination and non-flashing high-frequency highlights; the lake lifts bass ripples, mid reflection intensity and high glints. `applyReactiveProfile` (in `js/audio/reactive-settings.js`) maps analysis × preset × intensity × quality density into a caller-owned profile refreshed in place every frame
- **Controls & accessibility**: the expandable panel gains an Audio-reactive group above Music with an on/off toggle, Subtle/Balanced/Expressive presets and a 0–100% intensity slider (restrained Balanced 60% default). Settings persist under `localStorage` key `crystalbloom.audioReactive.v1` across track switches and reloads, use 44 px touch targets on mobile, and are disabled with visible notes under reduced motion or when Web Audio analysis is unavailable — without erasing saved preferences
- **Fallback**: if `AudioContext` is missing or analyser setup fails, playback continues silently through the normal media element while reactive visuals stay at zero and the UI explains that analysis is unavailable

**M10 Stage 6 — Lyrics & poetic visualization (preserved)**

- **Captions** are off by default. A new captions toggle appears in the View row only when the current track has timed text to show (a built-in soundtrack with poetic text, or an imported LRC/TXT with at least one timestamp), stays available under reduced motion and while the rest of the interface is concealed, and remembers its on/off preference across track switches for the session. Keyboard shortcut `C` (ignored while typing or with Ctrl/Alt/Meta) toggles captions, and the button exposes `aria-pressed`, `aria-keyshortcuts` and live labels
- Captions render in a dedicated floating layer (`js/ui/controls.js`, `.cinema-captions` in `css/controls.css`): a small uppercase source label (`Poetic text`, `Timed lyrics · LRC`, `Timed lyrics · TXT`), the previous line, the larger active line and the upcoming line. Each line is split at a natural word boundary into two balanced halves (`splitLyricHalves` — never mid-word) and presented cinematically on either side of the frame: the first half is right-aligned in an outer left column, the second half left-aligned in an outer right column, leaving a blank central safe zone so the flower, crystal shards and other focal elements stay unobstructed over every scene. Soft radial halos sit behind the outer columns only, and six small CSS motes drift along the outer edges. The active halves converge inward with a subtle luminous blur/opacity/translate entrance while the outgoing line ghosts away; previous and upcoming lines fade gently as they refresh. Poetic text uses an italic serif treatment (sans-serif for LRC/TXT). On narrow portrait screens and phones the halves stack in the upper sky above the flower with the source label centred and compact single-line previous/upcoming context; long lines switch to a denser, smaller active size. Layouts adapt from wide screens down to 320 px and short landscape heights; `prefers-reduced-motion` and the in-app reduced-motion still disable all caption animation and hide the motes while keeping captions readable
- Accessibility: the visual layer is `aria-hidden`; active lines are announced through a debounced (220 ms) visually hidden `role="status" aria-live="polite" aria-atomic="true"` region prefixed with the source label. Captions are independent of scene playback and warn nothing when unavailable; all caption text is escaped through `textContent`
- **Original built-in poetic text** lives in `js/audio/poetic-text.js`: ten original lines per bundled soundtrack, aligned to its 48 s sections and clearly labelled **Poetic text** with a visible note that it is original poetic text written for the soundtrack and **not song lyrics**. Built-in documents are cached and frozen. They are not editable as timestamps; choosing **Use poetic text** after importing custom lyrics restores the built-in text
- **Import `.lrc` or `.txt`**: imported files are read locally (no upload, no network, 512 KB limit) and replace the custom track's lyrics. LRC supports multiple `[mm:ss.xx]` timestamps on one line (each becomes its own caption line), `[ti:]`/`[ar:]`/`[al:]` metadata, `[offset:]` (a positive offset makes lines appear sooner; shifted times clamp at 0), centisecond/millisecond/colon-fraction timestamps and ignores enhanced `<mm:ss.xx>` word tags and comment lines. TXT keeps non-empty lines in order and starts untimed. Unsupported extensions, oversized files, empty files and LRC files with no timed lines produce inline `aria-live` errors without disturbing the current lyrics
- **Manual timing editor** for custom lyrics: every line shows its text, a timestamp input (`m:ss.xx`), a **Stamp** button that writes the *actual current audio position* (preview position while previewing), and **−0.1 / +0.1** nudge buttons. Enter or the input's change event commits a typed timestamp; clearing the field removes the timestamp; ArrowUp/ArrowDown on the focused input nudges by 0.1 s (Shift = 1 s); invalid entries are announced and reverted. Rows update in place so typing and nudging never lose focus, and the caption toggle appears as soon as the first line is timed. **Remove text** clears the custom track's lyrics; switching to a built-in keeps the custom lyrics in memory next to the stashed custom MP3 and restores them when the custom track returns; replacing or removing the custom track discards them
- **Audio-accurate synchronization**: captions resolve the previous/active/upcoming lines from `ms.previewing ? ms.previewTime : ms.audioTime` on every sync, never from the visual story clock. The sorted timed-line list is computed once per immutable lines array and cached, and line lookup uses the current real playback time. A line stays active from its timestamp until the next one, so the last line before a segment start stays visible at the segment start, a line that starts before a segment end remains visible until the segment wraps, and the final line stays active to the end of the track. This works across all four arrangements (Auto, Fit, Natural, Continuous), segment preview, seeking/scrubbing, pause/resume, speed changes and loop seams. Editing or stamping a timestamp replaces the lines array so captions refresh immediately
- `js/audio/lyrics.js` holds the pure Stage 6 helpers (`parseLrc`, `parseTxt`, `parseLyricsFile`, `parseTimestamp`, `formatTimestamp`, `sortedTimedLines`, `resolveTimedLines`, `resolveSortedTimedLines`, `stampLineTimestamp`, `setLineTimestamp`, `nudgeLineTimestamp`, `hasTimedLines`, `timedLineCount`, `splitLyricHalves`, `LYRICS_MAX_FILE_BYTES`) with no DOM or network dependencies
- `node --test tests/stage1.test.mjs tests/stage3.test.mjs tests/stage4.test.mjs tests/stage5.test.mjs tests/stage6.test.mjs` (**67 tests, all passing**) covers Stage 1–5 regressions plus timestamp parsing/formatting, LRC metadata/offset/multi-timestamp handling, TXT import, stamping/editing/nudging, previous/active/upcoming boundaries, all four arrangements, seeking/pausing/speed/loop seams, built-in poetic-text availability and labelling, balanced word-boundary lyric splitting, split/stacked caption UI, accessibility, reduced-motion and version contracts and absence of runtime network dependencies. A headless Chrome probe additionally verified every built-in soundtrack, uploaded MP3 + LRC/TXT import with inline errors, captions toggle/`C` shortcut and focus guards, stamping/editing/nudging, Fit/Natural/Continuous/Auto caption sync across segment boundaries, preview captions, custom cleanup and built-in stash/restore, repeated switching, 320/360/390 px layouts without overflow, split/stacked caption geometry across desktop, tablet, portrait, mobile and short-landscape viewports (separated halves, clear central focal safe zone, no viewport overflow), reduced motion and zero console errors

**M10 Stage 5 — Segment selection & loop synchronization (preserved)**

- The Music panel now has an **Arrangement** selector with short descriptions for all four modes: **Auto**, **Cinematic Fit**, **Cinematic Natural** (original tempo) and **Continuous**. It works for built-in and custom tracks; the segment editor appears only for uploaded MP3s, keeping the main experience uncluttered
- Uploaded MP3s gain an accessible **Loop segment** editor: a local waveform envelope decoded with `OfflineAudioContext` (rendered as canvas bars with the selected range highlighted and a text fallback note if decoding is unavailable), start and end range sliders with keyboard support, live start/end/duration readout, minimum 2-second validation, Preview, Apply segment, and Reset to full track. Draft selections are clearly marked as not applied; validation errors are announced with `aria-live`; controls meet 44 px touch targets down to 320 px wide
- **Auto** preserves Stage 3/4 behavior exactly: the 48 s story clock remains master, built-ins map 1:1 and custom tracks keep `mapStoryToAudio` with `audio.loop = true`, circular drift correction and the existing resync triggers. Applied segments are saved per custom track but ignored in Auto
- **Cinematic Fit** maps the selected segment across the 48 s loop using the approved position/rate formulas. Playback-rate limits are validated on the pure plan (`0.25×–4×` safe range); when a segment is too short or too long for the current story speed, the engine warns in the panel and falls back to original-tempo Natural mapping instead of seeking or using an unsafe rate
- **Cinematic Natural** keeps the original tempo and loops the selected segment at the 48 s visual boundary, including short segments looping within a cycle and long segments playing through until the loop boundary. Segment seams are anticipated with a short gain fade-out, then the engine seeks at zero gain and fades back in, so boundaries do not click or cut off abruptly
- **Continuous** plays the whole track with `audio.loop = true` at 1×, ignoring story seeks, scene shortcuts, speed changes, story pause and visual loop boundaries; it obeys music play/pause, reduced motion and hidden tabs, resumes from its paused position rather than re-seeking, and ignores any saved segment
- Segment **Preview** uses a separate short-lived audio element: the active track fades out while the preview fades in over the chosen range, the preview fades out near the selected end, and synced active music fades back in. Previews and fades are cancelled cleanly on rapid changes, track replacement/removal, hidden tabs, reduced motion and disposal, leaving no stale sources
- Switching custom MP3s to and from built-ins still stashes the custom file in session memory; the applied segment and arrangement survive the round trip. Built-in tracks reject custom segment edits and keep working across all arrangements
- `js/audio/playback-plan.js` holds the Stage 5 pure helpers (`validateSegment`, `resolveArrangement`, `fitWarning`, `fullSegment`, arrangement copy) and `js/audio/waveform.js` holds the pure waveform downsampling/mixing helpers. `js/audio/music-engine.js` exposes `setArrangement`, `setSegment`, `resetSegment`, `previewSegment`, `stopPreview` and `getActiveFile`, with arrangement/segment/preview fields in `snapshot()`
- `node --test tests/stage1.test.mjs tests/stage3.test.mjs tests/stage4.test.mjs tests/stage5.test.mjs` (**52 tests, all passing**) covers Stage 1–4 regressions plus segment validation/rejection, all four arrangements, short/long/full selections, 48 s loop seams, pause/resume/seek/speed, crossfades and rapid preview/track switching, Continuous across multiple visual loops, custom/built-in compatibility, reduced motion/hidden tabs/cleanup, waveform helpers and the 320 px accessible UI contract. A real headless Chrome probe additionally verified decoded waveform pixels, real MP3 preview/playback, measured clock drift in every mode, Fit fallback warnings, seam gain dips, rapid UI bursts, stash/restore, reduced motion, visibility interruption, keyboard sliders and 320 px layout

**M10 Stage 4 — Original built-in soundtracks & playback foundations (preserved)**

- Three bundled original soundtracks live under `assets/music/` and are catalogued in `js/audio/soundtracks.js`: **Cosmic Awakening** (atmospheric, mysterious ambient), **Crystal Dreams** (dreamy felt piano with delicate chimes) and **Celestial Bloom** (emotional cinematic build). Each is an original 48.000-second composition arranged around the visual landmarks (`0`, `9.6`, `20.6`, `27.0`, `32.45`, `38.8`, `42.0`, `48.0` s); no copyrighted commercial music, recordings, samples, external streaming or network requests are involved
- `tools/render_soundtracks.py` is the deterministic development-time pipeline: Python 3 + NumPy synthesis from numeric scores, circular folding of the reverb tail into the opening for a seamless loop, and LAME MP3 encoding through the ffmpeg binary bundled with `imageio_ffmpeg`. It is not shipped to the browser and adds no runtime dependency. The revised masters deliberately avoid synthetic sub-bass notes, swept thump drums, timpani hits and low pulses; pads/strings are voiced into warm low-mids, reverb is high-passed and short noise swells fade to zero before they end. The original full-length broadband air beds were removed: as constant 2.4–11.5 kHz noise layers they caused a persistent radio-like static that dominated quiet passages. High-frequency detail now comes from the instruments, chimes, piano/string harmonics and reverb alone. A circular high-pass/air shelf plus linear gain-only mastering replaces `tanh` saturation, so the waveform stays unclipped and unpumped. `tools/soundtrack_report.json` records automated checks including 48.000 s / 2,304,000 samples, 0 clipped samples, true-peak headroom, integrated LUFS, sub-bass/low-band energy and pulse behaviour, seam continuity, head/tail level balance, and quiet-passage high-band noise floor/flatness (`quiet_hf_rms_dbfs`, `quiet_hf_flatness`) to guard against reintroducing the static
- The Music section presents the three original soundtrack cards alongside the custom MP3 controls. Selecting a card loads the local asset through the same metadata/playback path as an MP3, never autoplays, and marks the active card with `aria-pressed`; Play/pause, mute, volume, remove, status chip and the `Built-in` / `My MP3` source badge work as before. Built-ins load directly when the static host supports seekable media; if the server omits HTTP Range support (for example Python's `http.server`), the engine transparently falls back to a temporary seekable Blob URL for the bundled MP3 and revokes it when the track is replaced, removed or disposed, so seeking and switching never stall. Built-in and custom loads prebuffer the incoming element at the story position before adoption; when a track is already audibly playing, the engine fades it out (`70 ms`) before swapping elements and fades the new track in (`170 ms`), so switching cannot hard-cut a waveform or leave a stalled `currentTime = 0` element. Rapid switches, pause/seek/speed changes during a switch and superseded loads clean up cancelled candidates, fade timers and error listeners; only one source remains attached and audible. Switching from a custom MP3 to a built-in keeps the custom file in session memory behind a `Use my MP3` button; the stashed object URL is reused on restore and revoked if restore fails, a different MP3 is chosen, the track is removed/replaced or the engine is disposed
- Stage 3 **Auto** playback is preserved exactly: the 48-second story clock stays master, built-ins map 1:1 (`storyTime % 48`) at the selected story speed, with the same circular drift correction and hard resync on seeks, scene shortcuts, scrubbing, pause/resume, speed changes and loop wraps. Custom MP3 mapping, validation, lifecycle and error behavior are unchanged; built-in load/media failures keep the previous good track and show built-in-specific messages
- `js/audio/playback-plan.js` provides the pure, DOM-free arrangement/segment foundations. Stage 4 activates built-ins in Auto only; Stage 5 builds all four arrangements and custom segment editing on top. To re-render the soundtrack assets locally, run `python tools/render_soundtracks.py` (requires NumPy and `imageio_ffmpeg`) and optionally `python tools/render_soundtracks.py --check`

**M10 Stage 3 — Audio engine & custom MP3 music (preserved)**

- The existing expandable panel gains a Music section: local MP3 selection, filename with duration/loop behavior, status chip (`No music`, `Checking…`, `Ready`, `Playing`, `Paused`), play/pause, mute/unmute, volume slider, replace and remove; the empty state explains that files stay local to the browser
- `js/audio/music-engine.js` validates `.mp3` files (extension, plausible MIME type, non-empty, decodable metadata within 20s) and reports helpful messages for unsupported, empty, unreadable, timed-out, blocked or failed playback; errors use an `aria-live` status and never break the story
- Files are read only through browser-local object URLs (`URL.createObjectURL`); no server, GitHub or external upload and no persistent storage are used. Previous URLs are revoked on replace, removal, failed decode and disposal, and old audio elements are paused and detached
- The 48-second story clock remains the master clock: audio position maps to `storyTime % duration` at the selected playback rate, with circular drift correction and hard resync on seeks, scene shortcuts, scrubbing, pause/resume, speed changes and loop wraps. Tracks shorter than 48s loop inside the cycle; tracks longer than 48s play their first 48s and restart with each visual loop (shown in the track details)
- Audio never autoplays: selecting a file only checks metadata, and playback starts from an explicit Play action. Story pause, reduced motion, hidden tabs and `pagehide` pause audio; resume, visibility changes and leaving reduced motion resynchronise it to the current story time. The music toggle is disabled under reduced motion
- Music controls sit inside `[data-crystal-ui]` so they never steer the canvas pointer effects, meet 44px mobile touch targets down to 320px wide, and keep keyboard focus usable (the hidden empty-state chooser moves focus to Play after a successful load)
- `node --test tests/stage1.test.mjs tests/stage3.test.mjs` plus the Stage 3 headless Chrome checks cover no-music behavior, valid/invalid files, object URL cleanup, playback controls, seeking, speeds, natural loops, hidden-tab/reduced-motion handling and mobile layouts; the Stage 2 headless Chrome suite is re-run as a regression

**M10 Stage 2 — Cinematic interface & interactive controls (preserved)**

- `js/ui/controls.js` renders a translucent bottom dock with timeline scrubber, current/total time, restart, previous/next scene, primary play/pause, active scene label and an expandable scenes/options panel
- Scene shortcuts (`js/ui/scenes.js`) derive their start times from the existing milestone exports: Cosmic Awakening, Floating Crystal Shards, Crystal Formation, Grand Bloom, Magical Lake and Starlight Return; previous/next wrap across them
- Playback speeds `0.5x`, `1x`, `1.5x` and `2x`; scrubbing pauses during pointer drag and resumes afterward only if playback was running
- Fullscreen requests on `.experience`, falling back to a concealed immersive view when unsupported or blocked; Hide interface conceals all controls behind a small restore pill, with `Escape` restoring them
- Reduced motion disables transport, scene shortcuts and speed buttons, notes the settled still, and keeps fullscreen/hide/restore usable
- Pointer and touch listeners in `js/main.js` ignore `[data-crystal-ui]` targets so interface gestures never steer the scene; all controls meet 44px touch targets down to 320px-wide viewports
- `node --test tests/stage1.test.mjs` plus the Stage 2 headless Chrome checks cover controls, seeking, speeds, scrub, fullscreen fallback, reduced motion and responsive layouts

**M10 Stage 1 — Timeline clock API & quality preservation (preserved)**

- `createLoopTimeline()` exposes explicit `pause()`, `resume()`, `seek(time)` and `setSpeed(speed)` controls alongside the original clock; the supported rates are `0.5x`, `1x`, `1.5x` and `2x`
- Story and ambient clocks scale and pause together; seeking moves only the story clock, leaving ambient phase and `cycleIndex` untouched unless natural playback wraps the 48-second loop
- `js/main.js` exports `controls` for the upcoming interface stages and keeps visibility changes, reduced-motion resets and hidden-tab behavior intact
- Quality presets (`auto`, `high`, `medium`, `low`) are available through `scene.setQuality()`; `auto` is the unchanged Milestone 9 budget (`9M` pixel budget and original densities)
- `node --test tests/stage1.test.mjs` covers seeking, pause/resume, speeds, repeated wraps, reduced-motion behavior and quality budgets

**Milestone 9 baseline — Seamless cinematic loop & final optimization (preserved)**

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

`python -m http.server` sends no cache headers, so Chrome may re-use previously cached ES modules. Every relative ES import carries an explicit `?v=` suffix, and `tests/stage8.test.mjs` fails if any import is unversioned, missing, conflicts with another version of the same module, or is unreachable from `js/main.js`. Current entry points are `js/main.js?v=23` and `css/controls.css?v=18`; the main graph uses `js/ui/controls.js?v=21`, `js/audio/music-engine.js?v=19`, `js/audio/reactive-settings.js?v=3`, `js/audio/audio-analysis.js?v=1`, `js/audio/playback-plan.js?v=18`, `js/audio/lyrics.js?v=17`, `js/audio/poetic-text.js?v=16`, `js/audio/waveform.js?v=15`, `js/audio/soundtracks.js?v=14`, `js/ui/scenes.js?v=14`, `js/scene/cosmic-scene.js?v=15`, `js/scene/loop-timeline.js?v=13`, `js/scene/flower.js?v=14`, `js/scene/magical-lake.js?v=13`, the other reactive scene layers at `?v=12` (`crystal-shards.js` and `aurora.js` at `?v=11`) and the remaining scene modules shared at `?v=9` or `?v=10`. Bump the suffix on changed files in `index.html` and the relative `import` paths whenever files change, and reload once after updating.

To run the full regression suite there are no installs required: `node --test tests/*.test.mjs` runs all unit tests and `node tools/browser-verify.mjs` runs the headless Chrome verification against the real MP3s, writing `tests/artifacts/browser-report.json` plus desktop, mobile, scene, lyrics and reactive screenshots. Set `CHROME_PATH` if Chrome/Edge is installed in a non-standard location.

## Structure

```text
CrystalBloom/
├── index.html
├── assets/
│   ├── favicon.svg
│   ├── grain.svg
│   └── music/
│       ├── cosmic-awakening.mp3
│       ├── crystal-dreams.mp3
│       └── celestial-bloom.mp3
├── css/
│   ├── reset.css
│   ├── main.css
│   └── controls.css
├── tests/
│   ├── artifacts/            (browser screenshots + report, generated)
│   ├── stage1.test.mjs
│   ├── stage3.test.mjs
│   ├── stage4.test.mjs
│   ├── stage5.test.mjs
│   ├── stage6.test.mjs
│   ├── stage7.test.mjs
│   └── stage8.test.mjs
├── tools/
│   ├── browser-verify.mjs
│   ├── render_soundtracks.py
│   └── soundtrack_report.json
└── js/
    ├── main.js
    ├── audio/
    │   ├── audio-analysis.js
    │   ├── lyrics.js
    │   ├── music-engine.js
    │   ├── playback-plan.js
    │   ├── poetic-text.js
    │   ├── reactive-settings.js
    │   ├── soundtracks.js
    │   └── waveform.js
    ├── core/
    │   ├── loop.js
    │   └── random.js
    ├── scene/
    │   ├── atmosphere.js
    │   ├── aurora.js
    │   ├── awakening.js
    │   ├── backdrop.js
    │   ├── cosmic-scene.js
    │   ├── crystal-formation.js
    │   ├── crystal-shards.js
    │   ├── field.js
    │   ├── flower-field.js
    │   ├── flower.js
    │   ├── loop-timeline.js
    │   ├── magical-lake.js
    │   ├── meteors.js
    │   ├── mountains.js
    │   ├── nebula.js
    │   ├── network.js
    │   ├── palette.js
    │   ├── particles.js
    │   └── sprites.js
    └── ui/
        ├── controls.js
        └── scenes.js
```
