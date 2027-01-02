import { PLAYBACK_SPEEDS } from '../scene/loop-timeline.js?v=15';
import {
  SCENES,
  TIMELINE_DURATION,
  sceneIndexAt,
} from './scenes.js?v=17';
import { SOUNDTRACKS } from '../audio/soundtracks.js?v=14';
import {
  ARRANGEMENTS,
  ARRANGEMENT_COPY,
  MIN_SEGMENT_LENGTH,
  validateSegment,
} from '../audio/playback-plan.js?v=20';
import {
  DEFAULT_WAVEFORM_BINS,
  buildWaveform,
  mixChannels,
} from '../audio/waveform.js?v=15';
import {
  LYRICS_MAX_FILE_BYTES,
  formatTimestamp,
  nudgeLineTimestamp,
  parseLyricsFile,
  parseTimestamp,
  resolveSortedTimedLines,
  setLineTimestamp,
  sortedTimedLines,
  splitLyricHalves,
  stampLineTimestamp,
  timedLineCount,
} from '../audio/lyrics.js?v=17';
import {
  POETIC_TEXT_LABEL,
  getPoeticText,
} from '../audio/poetic-text.js?v=16';
import {
  REACTIVE_PRESET_IDS,
  REACTIVE_PRESETS,
  loadReactiveSettings,
  normalizeReactiveIntensity,
  normalizeReactivePreset,
  normalizeReactiveSettings,
  saveReactiveSettings,
} from '../audio/reactive-settings.js?v=3';
import {
  VISUAL_CUSTOM_PRESET,
  VISUAL_PRESETS,
  VISUAL_PRESET_IDS,
  VISUAL_SETTINGS_SCHEMA,
  VISUAL_SETTING_GROUPS,
  applyVisualPreset,
  deriveVisualRenderParams,
  normalizeVisualSettings,
} from '../scene/visual-settings.js?v=4';

const ICON_BASE =
  'viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"';

const ICONS = {
  play: `<svg ${ICON_BASE}><path d="M8.5 5.4v13.2L19 12 8.5 5.4Z" fill="currentColor" stroke="none"/></svg>`,
  pause: `<svg ${ICON_BASE}><path d="M8 5.5h2.6v13H8zM13.4 5.5H16v13h-2.6z" fill="currentColor" stroke="none"/></svg>`,
  restart: `<svg ${ICON_BASE}><path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3 8.6"/><path d="M3 3.7v4.9h4.9"/></svg>`,
  prev: `<svg ${ICON_BASE}><path d="M18.5 5.5 9 12l9.5 6.5V5.5Z"/><path d="M6 5.5v13"/></svg>`,
  next: `<svg ${ICON_BASE}><path d="M5.5 5.5 15 12l-9.5 6.5V5.5Z"/><path d="M18 5.5v13"/></svg>`,
  chevron: `<svg ${ICON_BASE}><path d="m6 14.5 6-6 6 6"/></svg>`,
  fullscreen: `<svg ${ICON_BASE}><path d="M8 4H5.5A1.5 1.5 0 0 0 4 5.5V8"/><path d="M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8"/><path d="M4 16v2.5A1.5 1.5 0 0 0 5.5 20H8"/><path d="M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16"/></svg>`,
  exitFullscreen: `<svg ${ICON_BASE}><path d="M9 4v3.5A1.5 1.5 0 0 1 7.5 9H4"/><path d="M15 4v3.5A1.5 1.5 0 0 0 16.5 9H20"/><path d="M4 15h3.5A1.5 1.5 0 0 1 9 16.5V20"/><path d="M20 15h-3.5A1.5 1.5 0 0 0 15 16.5V20"/></svg>`,
  hide: `<svg ${ICON_BASE}><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><path d="m2 2 20 20"/></svg>`,
  show: `<svg ${ICON_BASE}><path d="M2.5 12s3.5-7 9.5-7 9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7Z"/><circle cx="12" cy="12" r="2.8"/></svg>`,
  musicNote: `<svg ${ICON_BASE}><path d="M9 18V5.5l10-2v12.2"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="15.7" r="2.5"/></svg>`,
  upload: `<svg ${ICON_BASE}><path d="M12 16V4.5"/><path d="m7.5 9 4.5-4.5L16.5 9"/><path d="M4.5 15.5v2.8A1.7 1.7 0 0 0 6.2 20h11.6a1.7 1.7 0 0 0 1.7-1.7v-2.8"/></svg>`,
  remove: `<svg ${ICON_BASE}><path d="M4.5 7h15"/><path d="M9.5 7V4.6h5V7"/><path d="M6.5 7 7.4 19.4h9.2L17.5 7"/><path d="M10.2 10.5v5.5M13.8 10.5v5.5"/></svg>`,
  volume: `<svg ${ICON_BASE}><path d="M4 9.5v5h3.2l4.3 3.6V5.9L7.2 9.5H4Z"/><path d="M15.2 9.2a4 4 0 0 1 0 5.6"/><path d="M17.7 6.7a7.5 7.5 0 0 1 0 10.6"/></svg>`,
  volumeMute: `<svg ${ICON_BASE}><path d="M4 9.5v5h3.2l4.3 3.6V5.9L7.2 9.5H4Z"/><path d="m15.5 9.5 4.5 5M20 9.5l-4.5 5"/></svg>`,
  captions: `<svg ${ICON_BASE}><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M9.8 10.3a2.1 2.1 0 1 0 0 3.4"/><path d="M15.9 10.3a2.1 2.1 0 1 0 0 3.4"/></svg>`,
  pulse: `<svg ${ICON_BASE}><path d="M3 12h3.6l2.2-6 4 12 2.4-6H21"/></svg>`,
  visual: `<svg ${ICON_BASE}><path d="M4 7h9M18 7h2M4 12h3M12 12h8M4 17h11M20 17h0"/><circle cx="15.5" cy="7" r="2.2"/><circle cx="9.5" cy="12" r="2.2"/><circle cx="17.5" cy="17" r="2.2"/></svg>`,
};

function readLyricsFileText(file) {
  if (file && typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    if (typeof FileReader === 'undefined') {
      reject(new Error('File reading unavailable'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Could not read file'));
    reader.readAsText(file);
  });
}

function formatTime(seconds) {
  const total = Number.isFinite(seconds) ? seconds : 0;
  const safe = Math.min(TIMELINE_DURATION, Math.max(0, total));
  const whole = Math.floor(safe + 1e-6);
  const minutes = Math.floor(whole / 60);
  const remainder = whole % 60;
  return `${minutes}:${String(remainder).padStart(2, '0')}`;
}

function padIndex(index) {
  return String(index).padStart(2, '0');
}

function formatTrackDuration(seconds) {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const whole = Math.floor(safe + 1e-6);
  const minutes = Math.floor(whole / 60);
  const remainder = whole % 60;
  return `${minutes}:${String(remainder).padStart(2, '0')}`;
}

function describeTrackDuration(seconds, arrangement = 'auto') {
  const length = formatTrackDuration(seconds);
  if (arrangement === 'fit') return `${length} · fitted to 48s`;
  if (arrangement === 'natural') return `${length} · original tempo`;
  if (arrangement === 'continuous') return `${length} · continuous`;
  if (seconds > TIMELINE_DURATION + 0.05) return `${length} · first 48s each loop`;
  if (seconds < TIMELINE_DURATION - 0.05) return `${length} · loops within 48s`;
  return `${length} · synced to 48s`;
}

function formatSegmentTime(seconds) {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  const whole = Math.floor(rest + 1e-6);
  const tenths = Math.floor((rest - whole) * 10 + 1e-6);
  return `${minutes}:${String(whole).padStart(2, '0')}.${Math.max(0, Math.min(9, tenths))}`;
}

function clampNumber(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function arrangementOptions() {
  return ARRANGEMENTS.map(
    (mode) =>
      `<option value="${mode}">${ARRANGEMENT_COPY[mode].label}</option>`,
  ).join('');
}

async function decodeWaveformFile(file) {
  const ContextClass =
    window.OfflineAudioContext ||
    window.webkitOfflineAudioContext ||
    window.AudioContext ||
    window.webkitAudioContext;
  if (!ContextClass || typeof file.arrayBuffer !== 'function') {
    throw new Error('Web Audio decoding unavailable');
  }
  const bytes = await file.arrayBuffer();
  if (!bytes || bytes.byteLength === 0) throw new Error('Empty audio file');
  const context = new ContextClass(1, 1, 44100);
  try {
    const buffer = await new Promise((resolve, reject) => {
      let settled = false;
      const succeed = (value) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      const fail = (error) => {
        if (settled) return;
        settled = true;
        reject(error || new Error('Audio decoding failed'));
      };
      try {
        const maybePromise = context.decodeAudioData(bytes.slice(0), succeed, fail);
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(succeed).catch(fail);
        }
      } catch (error) {
        fail(error);
      }
    });
    const bins = buildWaveform(mixChannels(buffer), DEFAULT_WAVEFORM_BINS);
    if (!bins.length) throw new Error('Waveform is empty');
    return bins;
  } finally {
    try {
      if (typeof context.close === 'function') {
        const closed = context.close();
        if (closed && typeof closed.catch === 'function') closed.catch(() => {});
      }
    } catch {
      /* Closing a suspended decoder is best-effort. */
    }
  }
}

function soundtrackCards() {
  return SOUNDTRACKS.map(
    (track, index) => `
      <button
        type="button"
        class="cinema-soundtrack"
        data-action="music-builtin"
        data-track-id="${track.id}"
        aria-pressed="false"
        aria-label="${track.title} — original soundtrack, ${track.mood}, 48 seconds"
      >
        <span class="cinema-soundtrack__top" aria-hidden="true">
          <span class="cinema-soundtrack__num">${padIndex(index + 1)}</span>
          <span class="cinema-soundtrack__state"></span>
        </span>
        <span class="cinema-soundtrack__title">${track.title}</span>
        <span class="cinema-soundtrack__desc">${track.description}</span>
        <span class="cinema-soundtrack__meta">${track.mood} · 0:48</span>
      </button>`,
  ).join('');
}

function reactivePresetButtons() {
  return REACTIVE_PRESET_IDS.map(
    (id) => `
      <button
        type="button"
        class="cinema-speed cinema-reactive__preset"
        data-reactive-preset="${id}"
        aria-pressed="${id === 'balanced'}"
        aria-label="${REACTIVE_PRESETS[id].label} audio reactivity"
      >${REACTIVE_PRESETS[id].label}</button>`,
  ).join('');
}

function formatVisualValue(fieldKey, value) {
  if (fieldKey === 'hueShift') {
    const rounded = Math.round(value);
    return rounded > 0 ? `+${rounded}°` : `${rounded}°`;
  }
  return `${Math.round(value * 100)}%`;
}

function visualFieldId(groupKey, fieldKey) {
  return `cinema-visual-${groupKey}-${fieldKey}`;
}

function visualRangePercent(field, value) {
  const span = field.max - field.min;
  if (!(span > 0)) return 0;
  return clampNumber(((value - field.min) / span) * 100, 0, 100);
}

function visualPresetButtons() {
  return VISUAL_PRESET_IDS.map((id) => {
    const preset = VISUAL_PRESETS[id];
    return `
      <button
        type="button"
        class="cinema-visual__preset"
        data-visual-preset="${id}"
        aria-pressed="false"
        aria-label="${preset.label} visual preset: ${preset.description}"
        title="${preset.description}"
      >
        <span class="cinema-visual__preset-dot" aria-hidden="true"></span>
        <span>${preset.label}</span>
      </button>`;
  }).join('');
}

function visualGroupsTemplate() {
  return VISUAL_SETTING_GROUPS.map((groupKey, groupIndex) => {
    const group = VISUAL_SETTINGS_SCHEMA[groupKey];
    const fields = Object.entries(group.fields)
      .map(([fieldKey, field]) => {
        const id = visualFieldId(groupKey, fieldKey);
        const valueId = `${id}-value`;
        const valueText = formatVisualValue(fieldKey, field.default);
        const percent = visualRangePercent(field, field.default);
        return `
          <div class="cinema-visual__field">
            <div class="cinema-visual__field-head">
              <label class="cinema-visual__field-label" for="${id}">${field.label}</label>
              <output
                class="cinema-visual__value"
                id="${valueId}"
                for="${id}"
                data-visual-value="${groupKey}.${fieldKey}"
              >${valueText}</output>
            </div>
            <input
              id="${id}"
              type="range"
              class="cinema-music__range cinema-visual__range"
              data-visual-field="${groupKey}.${fieldKey}"
              min="${field.min}"
              max="${field.max}"
              step="${field.step}"
              value="${field.default}"
              aria-label="${field.label}"
              aria-valuetext="${field.label}: ${valueText}"
              aria-describedby="${valueId}"
              style="--volume:${percent.toFixed(2)}%"
            >
          </div>`;
      })
      .join('');
    return `
      <details
        class="cinema-visual__group"
        data-visual-group="${groupKey}"
        ${groupIndex === 0 ? 'open' : ''}
      >
        <summary class="cinema-visual__summary">${group.label}</summary>
        <div class="cinema-visual__fields">${fields}</div>
      </details>`;
  }).join('');
}

function interfaceTemplate() {
  const ticks = SCENES.slice(1)
    .map((scene) => {
      const at = ((scene.start / TIMELINE_DURATION) * 100).toFixed(4);
      return `<span class="cinema-timeline__tick" style="--at:${at}%"></span>`;
    })
    .join('');

  const scenes = SCENES.map(
    (scene) => `
      <button
        type="button"
        class="cinema-scene"
        data-scene="${scene.id}"
        data-start="${scene.start}"
        aria-current="false"
      >
        <span class="cinema-scene__num">${padIndex(scene.index)}</span>
        <span class="cinema-scene__name">${scene.name}</span>
        <span class="cinema-scene__time">${formatTime(scene.start)}</span>
      </button>`,
  ).join('');

  const speeds = PLAYBACK_SPEEDS.map(
    (speed) => `
      <button
        type="button"
        class="cinema-speed"
        data-speed="${speed}"
        aria-pressed="${speed === 1}"
        aria-label="${speed} times playback speed"
      >${speed}×</button>`,
  ).join('');

  return `
    <div class="cinema-visual-shell" data-visual-shell>
      <button
        type="button"
        class="cinema-visual-toggle"
        data-action="toggle-visual"
        aria-expanded="false"
        aria-controls="cinema-visual-panel"
        aria-label="Show visual settings"
        title="Show visual settings"
      >
        ${ICONS.visual}
        <span class="cinema-visual-toggle__label">Visual settings</span>
      </button>

      <section
        class="cinema-visual-panel"
        id="cinema-visual-panel"
        data-visual-panel
        aria-label="Visual settings"
        hidden
        inert
      >
        <div
          class="cinema-visual"
          data-visual
          role="group"
          aria-labelledby="cinema-visual-label"
        >
          <div class="cinema-visual__head">
            <p class="cinema-panel__label" id="cinema-visual-label">
              ${ICONS.visual}
              <span>Visual settings</span>
            </p>
            <span class="cinema-visual__badge" data-visual-active>Crystal Paradise</span>
          </div>
          <p class="cinema-visual__description" data-visual-description></p>
          <div
            class="cinema-visual__presets"
            role="group"
            aria-labelledby="cinema-visual-presets-label"
          >
            <span
              class="cinema-visual__sublabel"
              id="cinema-visual-presets-label"
            >Preset</span>
            <div class="cinema-visual__preset-grid">
              ${visualPresetButtons()}
            </div>
          </div>
          <div class="cinema-visual__groups">
            ${visualGroupsTemplate()}
          </div>
          <div class="cinema-visual__actions">
            <button
              type="button"
              class="cinema-chip"
              data-action="visual-save"
            >Save custom configuration</button>
            <button
              type="button"
              class="cinema-chip"
              data-action="visual-restore"
              disabled
              title="No saved custom configuration yet"
            >Restore saved configuration</button>
            <button
              type="button"
              class="cinema-chip"
              data-action="visual-reset"
            >Reset to original defaults</button>
          </div>
          <p
            class="cinema-visual__status"
            data-visual-status
            role="status"
            aria-live="polite"
            hidden
          ></p>
        </div>
      </section>
    </div>

    <div class="cinema-music-shell" data-music-shell>
      <button
        type="button"
        class="cinema-music-toggle"
        data-action="toggle-music"
        aria-expanded="false"
        aria-controls="cinema-music-panel"
        aria-label="Show music and audio reactive settings"
        title="Show music and audio reactive settings"
      >
        ${ICONS.musicNote}
        <span class="cinema-music-toggle__label">Music</span>
      </button>

      <section
        class="cinema-music-panel"
        id="cinema-music-panel"
        data-music-panel
        aria-label="Music and audio reactive settings"
        hidden
        inert
      >
        <div
          class="cinema-reactive"
          data-reactive
          role="group"
          aria-labelledby="cinema-reactive-label"
        >
          <div class="cinema-reactive__head">
            <p class="cinema-panel__label" id="cinema-reactive-label">
              ${ICONS.pulse}
              <span>Audio reactive</span>
            </p>
            <button
              type="button"
              class="cinema-chip cinema-reactive__toggle"
              data-action="reactive-toggle"
              data-reactive-toggle
              aria-pressed="true"
              aria-label="Audio-reactive visuals"
            >
              <span class="cinema-reactive__dot" aria-hidden="true"></span>
              <span data-reactive-toggle-label>On</span>
            </button>
          </div>

          <div class="cinema-reactive__body" data-reactive-body>
            <div class="cinema-reactive__presets">
              <span
                class="cinema-reactive__sublabel"
                id="cinema-reactive-presets-label"
              >Preset</span>
              <div
                class="cinema-segmented cinema-reactive__segmented"
                role="group"
                aria-labelledby="cinema-reactive-presets-label"
              >
                ${reactivePresetButtons()}
              </div>
            </div>

            <div class="cinema-reactive__intensity">
              <label
                class="cinema-reactive__sublabel"
                for="cinema-reactive-intensity"
              >Intensity</label>
              <input
                id="cinema-reactive-intensity"
                type="range"
                class="cinema-music__range cinema-reactive__range"
                data-reactive-intensity
                min="0"
                max="100"
                step="5"
                value="60"
                aria-valuetext="60% intensity"
              >
              <span
                class="cinema-music__percent"
                data-reactive-intensity-label
              >60%</span>
            </div>
          </div>

          <p class="cinema-reactive__note" data-reactive-note hidden>
            Reduced motion is on — audio-reactive visuals stay still.
          </p>
          <p class="cinema-reactive__note" data-reactive-unavailable hidden>
            Audio analysis is unavailable here — visuals stay still.
          </p>
        </div>

        <div
          class="cinema-music"
          data-music
          data-music-state="empty"
          role="group"
          aria-labelledby="cinema-music-label"
        >
          <div class="cinema-music__head">
            <p class="cinema-panel__label" id="cinema-music-label">
              ${ICONS.musicNote}
              <span>Music</span>
            </p>
            <span class="cinema-music__status" data-music-status aria-live="polite">No music</span>
          </div>

          <input
            type="file"
            class="sr-only"
            data-music-input
            accept=".mp3,audio/mpeg,audio/mp3"
            aria-label="Choose an MP3 file"
            tabindex="-1"
          >

          <div
            class="cinema-music__library"
            role="group"
            aria-labelledby="cinema-library-label"
          >
            <div class="cinema-music__subhead-row">
              <p class="cinema-music__subhead" id="cinema-library-label">
                Original soundtracks
              </p>
              <span class="cinema-music__subnote">48 s cinematic loops</span>
            </div>
            <div class="cinema-music__cards">
              ${soundtrackCards()}
            </div>
          </div>

          <div class="cinema-music__track" data-music-track hidden>
            <div class="cinema-music__track-main">
              <span class="cinema-music__icon" aria-hidden="true">${ICONS.musicNote}</span>
              <div class="cinema-music__meta">
                <span class="cinema-music__nameline">
                  <span class="cinema-music__name" data-music-name></span>
                  <span class="cinema-music__source" data-music-source hidden></span>
                </span>
                <span class="cinema-music__detail" data-music-detail></span>
              </div>
              <div class="cinema-music__actions">
                <button
                  type="button"
                  class="cinema-chip cinema-chip--accent cinema-music__toggle"
                  data-action="music-toggle"
                  aria-label="Play music"
                >
                  <span class="cinema-music__toggle-icon cinema-music__toggle-icon--play">${ICONS.play}</span>
                  <span class="cinema-music__toggle-icon cinema-music__toggle-icon--pause">${ICONS.pause}</span>
                  <span data-music-toggle-label>Play</span>
                </button>
                <button
                  type="button"
                  class="cinema-chip"
                  data-action="music-choose"
                  data-music-replace
                  aria-label="Replace music track with an MP3"
                  hidden
                >
                  ${ICONS.upload}
                  <span>Replace</span>
                </button>
                <button
                  type="button"
                  class="cinema-chip"
                  data-action="music-remove"
                  aria-label="Remove music track"
                >
                  ${ICONS.remove}
                  <span>Remove</span>
                </button>
              </div>
            </div>

            <div class="cinema-music__volume">
              <button
                type="button"
                class="cinema-icon-btn cinema-music__mute"
                data-action="music-mute"
                aria-label="Mute music"
                aria-pressed="false"
              >
                <span class="cinema-music__mute-icon cinema-music__mute-icon--on">${ICONS.volume}</span>
                <span class="cinema-music__mute-icon cinema-music__mute-icon--off">${ICONS.volumeMute}</span>
              </button>
              <input
                type="range"
                class="cinema-music__range"
                data-music-volume
                min="0"
                max="100"
                step="1"
                value="70"
                aria-label="Music volume"
                aria-valuetext="70%"
              >
              <span class="cinema-music__percent" data-music-volume-label>70%</span>
            </div>

            <div class="cinema-music__arrangement">
              <div class="cinema-music__arrangement-row">
                <label class="cinema-music__arrangement-label" for="cinema-music-arrangement">
                  Arrangement
                </label>
                <select
                  id="cinema-music-arrangement"
                  class="cinema-music__select"
                  data-music-arrangement
                  aria-describedby="cinema-arrangement-desc cinema-arrangement-warning"
                >
                  ${arrangementOptions()}
                </select>
              </div>
              <p class="cinema-music__arrangement-desc" id="cinema-arrangement-desc" data-music-arrangement-desc></p>
              <p
                class="cinema-music__warning"
                id="cinema-arrangement-warning"
                data-music-arrangement-warning
                role="status"
                aria-live="polite"
                hidden
              ></p>
            </div>

            <div
              class="cinema-music__segment"
              data-music-segment
              role="group"
              aria-labelledby="cinema-segment-title"
              hidden
            >
              <div class="cinema-music__segment-head">
                <p class="cinema-music__editor-title" id="cinema-segment-title">Loop segment</p>
                <span class="cinema-music__segment-ignored" data-music-segment-ignored hidden>
                  Saved for Cinematic modes
                </span>
              </div>

              <div class="cinema-music__readout" data-music-segment-readout aria-live="off">
                <span>Start <strong data-music-segment-start-label>0:00.0</strong></span>
                <span>End <strong data-music-segment-end-label>0:00.0</strong></span>
                <span>Duration <strong data-music-segment-duration-label>0:00.0</strong></span>
              </div>

              <div class="cinema-music__wave" data-music-waveform-wrap>
                <canvas
                  class="cinema-music__wave-canvas"
                  data-music-waveform
                  width="640"
                  height="72"
                  role="img"
                  aria-label="Audio waveform with the selected loop segment highlighted"
                ></canvas>
                <p class="cinema-music__wave-note" data-music-waveform-note hidden></p>
              </div>

              <div class="cinema-music__segment-controls">
                <label class="cinema-music__segment-control" for="cinema-segment-start">
                  <span class="cinema-music__segment-control-label">Segment start</span>
                  <input
                    id="cinema-segment-start"
                    class="cinema-music__range cinema-music__segment-range"
                    type="range"
                    data-music-segment-start
                    min="0"
                    max="48"
                    step="0.05"
                    value="0"
                    aria-label="Segment start time"
                  >
                </label>
                <label class="cinema-music__segment-control" for="cinema-segment-end">
                  <span class="cinema-music__segment-control-label">Segment end</span>
                  <input
                    id="cinema-segment-end"
                    class="cinema-music__range cinema-music__segment-range"
                    type="range"
                    data-music-segment-end
                    min="0"
                    max="48"
                    step="0.05"
                    value="48"
                    aria-label="Segment end time"
                  >
                </label>
              </div>

              <p
                class="cinema-music__segment-status"
                data-music-segment-status
                role="status"
                aria-live="polite"
              ></p>

              <div class="cinema-music__segment-actions">
                <button
                  type="button"
                  class="cinema-chip"
                  data-action="music-segment-preview"
                  data-music-segment-preview
                  aria-pressed="false"
                >
                  <span class="cinema-music__toggle-icon cinema-music__toggle-icon--play">${ICONS.play}</span>
                  <span class="cinema-music__segment-stop-icon">${ICONS.pause}</span>
                  <span data-music-segment-preview-label>Preview</span>
                </button>
                <button
                  type="button"
                  class="cinema-chip cinema-chip--accent"
                  data-action="music-segment-apply"
                  data-music-segment-apply
                >
                  Apply segment
                </button>
                <button
                  type="button"
                  class="cinema-chip"
                  data-action="music-segment-reset"
                  data-music-segment-reset
                >
                  Reset to full track
                </button>
              </div>
            </div>

            <div
              class="cinema-music__lyrics"
              data-music-lyrics
              role="group"
              aria-labelledby="cinema-lyrics-title"
            >
              <div class="cinema-music__lyrics-head">
                <p class="cinema-music__editor-title" id="cinema-lyrics-title">
                  Lyrics &amp; poetic text
                </p>
                <span class="cinema-music__lyrics-badge" data-lyrics-badge></span>
              </div>
              <p class="cinema-music__lyrics-note" data-lyrics-note></p>
              <input
                type="file"
                class="sr-only"
                data-lyrics-input
                accept=".lrc,.txt,text/plain"
                aria-label="Import an LRC timed lyrics file or a TXT lyrics file"
                tabindex="-1"
              >
              <div class="cinema-music__lyrics-actions">
                <button
                  type="button"
                  class="cinema-chip"
                  data-action="lyrics-import"
                  data-lyrics-import
                >
                  ${ICONS.upload}
                  <span>Import LRC / TXT</span>
                </button>
                <button
                  type="button"
                  class="cinema-chip"
                  data-action="lyrics-poetic"
                  data-lyrics-poetic
                  hidden
                >
                  <span>Use poetic text</span>
                </button>
                <button
                  type="button"
                  class="cinema-chip"
                  data-action="lyrics-clear"
                  data-lyrics-clear
                  hidden
                >
                  ${ICONS.remove}
                  <span>Remove text</span>
                </button>
              </div>
              <p
                class="cinema-music__lyrics-status"
                data-lyrics-status
                role="status"
                aria-live="polite"
                hidden
              ></p>
              <div class="cinema-music__lyrics-editor" data-lyrics-editor hidden>
                <p class="cinema-music__lyrics-hint" data-lyrics-editor-hint>
                  Edit timestamps as m:ss.xx, or Stamp a line at the current
                  audio position. Nudge moves a line by 0.1 s; Arrow Up/Down
                  also nudges (Shift for 1 s).
                </p>
                <ol class="cinema-lyric-lines" data-lyrics-lines></ol>
              </div>
            </div>
          </div>

          <div class="cinema-music__custom" data-music-custom>
            <p class="cinema-music__hint" data-music-custom-hint>
              Add your own MP3, then trim a loop segment and choose how it
              follows the story.
            </p>
            <div class="cinema-music__custom-actions">
              <button
                type="button"
                class="cinema-chip"
                data-action="music-restore-custom"
                data-music-restore
                aria-label="Use my MP3"
                hidden
              >
                ${ICONS.musicNote}
                <span>Use my MP3</span>
              </button>
              <button
                type="button"
                class="cinema-chip cinema-chip--accent"
                data-action="music-choose"
                data-music-choose-custom
                aria-label="Choose an MP3 file"
              >
                ${ICONS.upload}
                <span>Choose MP3</span>
              </button>
            </div>
          </div>

          <p
            class="cinema-music__message"
            data-music-message
            role="status"
            aria-live="polite"
            hidden
          ></p>
        </div>
      </section>
    </div>

    <div class="cinema__main" data-cinema-main>
      <div class="cinema-dock" role="group" aria-label="Cinematic controls">
        <div class="cinema-dock__controls" role="group" aria-label="Primary controls">
          <button
            type="button"
            class="cinema-dock__control"
            data-action="toggle-panel"
            data-panel-trigger="scenes"
            aria-expanded="false"
            aria-controls="cinema-panel"
            aria-label="Scenes"
            title="Scenes"
          >
            <span class="cinema-dock__control-label">Scenes</span>
          </button>
          <button
            type="button"
            class="cinema-dock__control cinema-dock__control--speed"
            data-action="toggle-speed"
            data-panel-trigger="speed"
            aria-expanded="false"
            aria-controls="cinema-panel"
            aria-label="Playback speed"
            title="Playback speed"
          >
            <span class="cinema-dock__control-label">Playback speed</span>
            <span class="cinema-dock__control-value" data-speed-label>1×</span>
          </button>
          <button
            type="button"
            class="cinema-dock__control"
            data-action="toggle-view"
            data-panel-trigger="view"
            aria-expanded="false"
            aria-controls="cinema-panel"
            aria-label="View"
            title="View"
          >
            <span class="cinema-dock__control-label">View</span>
          </button>
        </div>
      </div>

      <section
        class="cinema-panel"
        id="cinema-panel"
        data-panel
        data-panel-mode="scenes"
        aria-label="Scenes and transport"
        hidden
      >
        <p class="cinema-panel__note" data-reduced-note hidden>
          Reduced motion is on — playback is paused on the final still.
        </p>

        <div class="cinema-panel__section cinema-panel__section--scenes" data-panel-section="scenes">
          <div class="cinema-dock__row">
            <span class="cinema-dock__scene" data-scene-label>Cosmic Awakening</span>

            <div class="cinema-transport" role="group" aria-label="Transport">
              <button
                type="button"
                class="cinema-icon-btn"
                data-action="restart"
                aria-label="Restart from beginning"
                title="Restart"
              >${ICONS.restart}</button>
              <button
                type="button"
                class="cinema-icon-btn"
                data-action="prev"
                aria-label="Previous scene"
                title="Previous scene"
              >${ICONS.prev}</button>
              <button
                type="button"
                class="cinema-icon-btn cinema-play"
                data-action="toggle-play"
                aria-label="Pause"
                title="Pause"
              >
                <span class="cinema-play__icon cinema-play__icon--pause">${ICONS.pause}</span>
                <span class="cinema-play__icon cinema-play__icon--play">${ICONS.play}</span>
              </button>
              <button
                type="button"
                class="cinema-icon-btn"
                data-action="next"
                aria-label="Next scene"
                title="Next scene"
              >${ICONS.next}</button>
            </div>
          </div>

          <div class="cinema-timeline">
            <span class="cinema-time" data-current-time>0:00</span>
            <div class="cinema-timeline__track">
              <span class="cinema-timeline__ticks" aria-hidden="true">${ticks}</span>
              <input
                type="range"
                class="cinema-timeline__range"
                data-timeline
                min="0"
                max="${TIMELINE_DURATION}"
                step="0.01"
                value="0"
                aria-label="Timeline"
                aria-valuetext="0:00 of ${formatTime(TIMELINE_DURATION)}"
              >
            </div>
            <span class="cinema-time cinema-time--total">${formatTime(TIMELINE_DURATION)}</span>
          </div>

          <div class="cinema-panel__group">
            <p class="cinema-panel__label" id="cinema-scenes-label">Scenes</p>
            <div class="cinema-scenes" role="group" aria-labelledby="cinema-scenes-label">
              ${scenes}
            </div>
          </div>
        </div>

        <div class="cinema-panel__section cinema-panel__section--speed" data-panel-section="speed" hidden>
          <div class="cinema-panel__group cinema-panel__group--speed">
            <p class="cinema-panel__label" id="cinema-speed-label">Playback speed</p>
            <div class="cinema-segmented" role="group" aria-labelledby="cinema-speed-label">
              ${speeds}
            </div>
          </div>
        </div>

        <div class="cinema-panel__section cinema-panel__section--view" data-panel-section="view" hidden>
          <div class="cinema-panel__group cinema-panel__group--view">
            <p class="cinema-panel__label" id="cinema-view-label">View</p>
            <div class="cinema-view" role="group" aria-labelledby="cinema-view-label">
              <button
                type="button"
                class="cinema-chip cinema-chip--captions"
                data-action="toggle-captions"
                data-captions-toggle
                aria-pressed="false"
                aria-label="Show captions"
                aria-keyshortcuts="C"
                title="Show captions (C)"
                hidden
              >
                ${ICONS.captions}
                <span>Captions</span>
              </button>
              <button
                type="button"
                class="cinema-chip"
                data-action="fullscreen"
                aria-pressed="false"
                aria-label="Enter fullscreen"
              >
                <span class="cinema-chip__icon cinema-chip__icon--enter">${ICONS.fullscreen}</span>
                <span class="cinema-chip__icon cinema-chip__icon--exit">${ICONS.exitFullscreen}</span>
                <span data-fullscreen-label>Fullscreen</span>
              </button>
              <button
                type="button"
                class="cinema-chip"
                data-action="hide-interface"
                aria-label="Hide interface"
              >
                ${ICONS.hide}
                <span>Hide interface</span>
              </button>
            </div>
          </div>
        </div>

      </section>
    </div>

    <div
      class="cinema-captions"
      data-captions
      data-kind="poetic"
      hidden
      aria-hidden="true"
    >
      <p class="cinema-captions__kind" data-captions-kind></p>
      <div class="cinema-captions__stage">
        <span class="cinema-captions__motes" aria-hidden="true">
          <span class="cinema-captions__mote"></span>
          <span class="cinema-captions__mote"></span>
          <span class="cinema-captions__mote"></span>
          <span class="cinema-captions__mote"></span>
          <span class="cinema-captions__mote"></span>
          <span class="cinema-captions__mote"></span>
        </span>
        <p class="cinema-captions__line cinema-captions__line--prev" data-captions-prev hidden><span class="cinema-captions__half cinema-captions__half--left" data-captions-prev-left></span> <span class="cinema-captions__half cinema-captions__half--right" data-captions-prev-right></span></p>
        <div class="cinema-captions__active-wrap" data-captions-active-wrap hidden>
          <p class="cinema-captions__line cinema-captions__line--active cinema-captions__line--ghost" data-captions-active-ghost><span class="cinema-captions__half cinema-captions__half--left" data-captions-ghost-left></span> <span class="cinema-captions__half cinema-captions__half--right" data-captions-ghost-right></span></p>
          <p class="cinema-captions__line cinema-captions__line--active" data-captions-active><span class="cinema-captions__half cinema-captions__half--left" data-captions-active-left></span> <span class="cinema-captions__half cinema-captions__half--right" data-captions-active-right></span></p>
        </div>
        <p class="cinema-captions__line cinema-captions__line--next" data-captions-next hidden><span class="cinema-captions__half cinema-captions__half--left" data-captions-next-left></span> <span class="cinema-captions__half cinema-captions__half--right" data-captions-next-right></span></p>
      </div>
    </div>

    <p
      class="sr-only"
      data-captions-live
      role="status"
      aria-live="polite"
      aria-atomic="true"
    ></p>

    <button
      type="button"
      class="cinema-restore"
      data-action="restore"
      aria-label="Show controls"
      title="Show controls"
    >${ICONS.show}</button>
  `;
}

/**
 * Binds the cinematic interface to the Stage 1 clock controller.
 * The interface never owns time: every action delegates to `clock`.
 */
export function createCinematicInterface({
  clock,
  root,
  host,
  music = null,
  onAudioReactiveChange = null,
}) {
  if (!clock || !root) return null;

  root.innerHTML = interfaceTemplate();

  const els = {
    main: root.querySelector('[data-cinema-main]'),
    panel: root.querySelector('[data-panel]'),
    panelToggle: root.querySelector('[data-action="toggle-panel"]'),
    speedToggle: root.querySelector('[data-action="toggle-speed"]'),
    viewToggle: root.querySelector('[data-action="toggle-view"]'),
    panelTriggers: [...root.querySelectorAll('[data-panel-trigger]')],
    panelSections: [...root.querySelectorAll('[data-panel-section]')],
    speedLabel: root.querySelector('[data-speed-label]'),
    restart: root.querySelector('[data-action="restart"]'),
    prev: root.querySelector('[data-action="prev"]'),
    next: root.querySelector('[data-action="next"]'),
    play: root.querySelector('[data-action="toggle-play"]'),
    timeline: root.querySelector('[data-timeline]'),
    currentTime: root.querySelector('[data-current-time]'),
    sceneLabel: root.querySelector('[data-scene-label]'),
    reducedNote: root.querySelector('[data-reduced-note]'),
    visualShell: root.querySelector('[data-visual-shell]'),
    visualToggle: root.querySelector('[data-action="toggle-visual"]'),
    visualPanel: root.querySelector('[data-visual-panel]'),
    visual: root.querySelector('[data-visual]'),
    visualActive: root.querySelector('[data-visual-active]'),
    visualDescription: root.querySelector('[data-visual-description]'),
    visualPresets: [...root.querySelectorAll('[data-visual-preset]')],
    visualFields: [...root.querySelectorAll('[data-visual-field]')],
    visualValues: [...root.querySelectorAll('[data-visual-value]')],
    visualSave: root.querySelector('[data-action="visual-save"]'),
    visualRestore: root.querySelector('[data-action="visual-restore"]'),
    visualReset: root.querySelector('[data-action="visual-reset"]'),
    visualStatus: root.querySelector('[data-visual-status]'),
    musicShell: root.querySelector('[data-music-shell]'),
    musicPanelToggle: root.querySelector('[data-action="toggle-music"]'),
    musicPanel: root.querySelector('[data-music-panel]'),
    reactive: root.querySelector('[data-reactive]'),
    reactiveToggle: root.querySelector('[data-reactive-toggle]'),
    reactiveToggleLabel: root.querySelector('[data-reactive-toggle-label]'),
    reactiveBody: root.querySelector('[data-reactive-body]'),
    reactivePresets: [...root.querySelectorAll('[data-reactive-preset]')],
    reactiveIntensity: root.querySelector('[data-reactive-intensity]'),
    reactiveIntensityLabel: root.querySelector('[data-reactive-intensity-label]'),
    reactiveNote: root.querySelector('[data-reactive-note]'),
    reactiveUnavailable: root.querySelector('[data-reactive-unavailable]'),
    fullscreen: root.querySelector('[data-action="fullscreen"]'),
    fullscreenLabel: root.querySelector('[data-fullscreen-label]'),
    hide: root.querySelector('[data-action="hide-interface"]'),
    restore: root.querySelector('[data-action="restore"]'),
    scenes: [...root.querySelectorAll('[data-scene]')],
    speeds: [...root.querySelectorAll('[data-speed]')],
    music: root.querySelector('[data-music]'),
    musicInput: root.querySelector('[data-music-input]'),
    musicBuiltin: [...root.querySelectorAll('[data-action="music-builtin"]')],
    musicCustom: root.querySelector('[data-music-custom]'),
    musicCustomHint: root.querySelector('[data-music-custom-hint]'),
    musicRestore: root.querySelector('[data-action="music-restore-custom"]'),
    musicChooseCustom: root.querySelector('[data-music-choose-custom]'),
    musicReplace: root.querySelector('[data-music-replace]'),
    musicTrack: root.querySelector('[data-music-track]'),
    musicName: root.querySelector('[data-music-name]'),
    musicSource: root.querySelector('[data-music-source]'),
    musicDetail: root.querySelector('[data-music-detail]'),
    musicStatus: root.querySelector('[data-music-status]'),
    musicChoose: [...root.querySelectorAll('[data-action="music-choose"]')],
    musicToggle: root.querySelector('[data-action="music-toggle"]'),
    musicToggleLabel: root.querySelector('[data-music-toggle-label]'),
    musicRemove: root.querySelector('[data-action="music-remove"]'),
    musicMute: root.querySelector('[data-action="music-mute"]'),
    musicVolume: root.querySelector('[data-music-volume]'),
    musicVolumeLabel: root.querySelector('[data-music-volume-label]'),
    musicMessage: root.querySelector('[data-music-message]'),
    musicArrangement: root.querySelector('[data-music-arrangement]'),
    musicArrangementDesc: root.querySelector('[data-music-arrangement-desc]'),
    musicArrangementWarning: root.querySelector('[data-music-arrangement-warning]'),
    musicSegment: root.querySelector('[data-music-segment]'),
    musicSegmentIgnored: root.querySelector('[data-music-segment-ignored]'),
    musicSegmentStartLabel: root.querySelector('[data-music-segment-start-label]'),
    musicSegmentEndLabel: root.querySelector('[data-music-segment-end-label]'),
    musicSegmentDurationLabel: root.querySelector('[data-music-segment-duration-label]'),
    musicWaveWrap: root.querySelector('[data-music-waveform-wrap]'),
    musicWaveCanvas: root.querySelector('[data-music-waveform]'),
    musicWaveNote: root.querySelector('[data-music-waveform-note]'),
    musicSegmentStart: root.querySelector('[data-music-segment-start]'),
    musicSegmentEnd: root.querySelector('[data-music-segment-end]'),
    musicSegmentStatus: root.querySelector('[data-music-segment-status]'),
    musicSegmentPreview: root.querySelector('[data-music-segment-preview]'),
    musicSegmentPreviewLabel: root.querySelector('[data-music-segment-preview-label]'),
    musicSegmentApply: root.querySelector('[data-music-segment-apply]'),
    musicSegmentReset: root.querySelector('[data-music-segment-reset]'),
    musicLyrics: root.querySelector('[data-music-lyrics]'),
    musicLyricsBadge: root.querySelector('[data-lyrics-badge]'),
    musicLyricsNote: root.querySelector('[data-lyrics-note]'),
    musicLyricsInput: root.querySelector('[data-lyrics-input]'),
    musicLyricsImport: root.querySelector('[data-lyrics-import]'),
    musicLyricsPoetic: root.querySelector('[data-lyrics-poetic]'),
    musicLyricsClear: root.querySelector('[data-lyrics-clear]'),
    musicLyricsStatus: root.querySelector('[data-lyrics-status]'),
    musicLyricsEditor: root.querySelector('[data-lyrics-editor]'),
    musicLyricsLines: root.querySelector('[data-lyrics-lines]'),
    captionsToggle: root.querySelector('[data-captions-toggle]'),
    captionsLayer: root.querySelector('[data-captions]'),
    captionsKind: root.querySelector('[data-captions-kind]'),
    captionsPrev: root.querySelector('[data-captions-prev]'),
    captionsPrevLeft: root.querySelector('[data-captions-prev-left]'),
    captionsPrevRight: root.querySelector('[data-captions-prev-right]'),
    captionsActiveWrap: root.querySelector('[data-captions-active-wrap]'),
    captionsActive: root.querySelector('[data-captions-active]'),
    captionsActiveLeft: root.querySelector('[data-captions-active-left]'),
    captionsActiveRight: root.querySelector('[data-captions-active-right]'),
    captionsGhost: root.querySelector('[data-captions-active-ghost]'),
    captionsGhostLeft: root.querySelector('[data-captions-ghost-left]'),
    captionsGhostRight: root.querySelector('[data-captions-ghost-right]'),
    captionsNext: root.querySelector('[data-captions-next]'),
    captionsNextLeft: root.querySelector('[data-captions-next-left]'),
    captionsNextRight: root.querySelector('[data-captions-next-right]'),
    captionsLive: root.querySelector('[data-captions-live]'),
  };

  const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
  const totalLabel = formatTime(TIMELINE_DURATION);
  const transportControls = [
    els.restart,
    els.prev,
    els.play,
    els.next,
    els.timeline,
    ...els.scenes,
    ...els.speeds,
  ];

  let reduceMotion = motionPreference.matches;
  let panelOpen = false;
  let visualPanelOpen = false;
  let concealed = false;
  let musicPanelOpen = false;
  let panelMode = 'scenes';
  let scrubbing = false;
  let resumeAfterScrub = false;
  let lastActiveScene = -1;
  let lastPaused = null;
  let lastSpeed = null;
  let lastTime = null;
  let lastProgress = null;
  let lastMusicKey = '';
  let lastMusicSnapshot = null;
  let draftTrackKey = '';
  let draftAppliedKey = '';
  let segmentDraft = { start: 0, end: 0 };
  let segmentNotice = { text: '', error: false };
  let waveformState = { key: '', token: 0, status: 'idle', bins: [] };
  let waveformTokenSeq = 0;
  let lastPreviewDraw = -1;

  /* Stage 7 — audio-reactive environment settings, persisted locally. */
  let reactiveSettings = loadReactiveSettings();
  let reactiveUnavailableState = false;
  let lastReactiveUiKey = '';

  /* M11-C — visual customization panel state (active settings live in main). */
  const visualFieldInputs = new Map(
    els.visualFields.map((input) => [input.dataset.visualField, input]),
  );
  const visualValueOutputs = new Map(
    els.visualValues.map((output) => [output.dataset.visualValue, output]),
  );
  let visualSettings = normalizeVisualSettings();
  let savedVisualSettings = null;
  let visualStatus = { text: '', error: false };
  let lastVisualUiKey = '';
  let lastVisualRevision = null;
  let lastAppliedVisualFilterKey = null;

  /* Stage 6 — timed lyrics, poetic text and captions. */
  let captionsEnabled = false;
  let captionsAvailable = false;
  let lastCaptionKey = '';
  let lastCaptionActiveKey = '';
  let lastCaptionPrevText = '';
  let lastCaptionNextText = '';
  let captionSortCache = { linesRef: null, sorted: [] };
  let captionAnnounceTimer = null;
  let announceSeq = 0;
  let builtinLyricOverrides = new Map();
  let customLyricDoc = null;
  let lyricDocSeq = 0;
  let lyricLoadToken = 0;
  let lyricsBusy = false;
  let lyricsNotice = { text: '', error: false };
  let lyricsEditorKey = '';
  let lastLyricsPanelKey = '';
  let lastLyricsTrackKey = '';

  function trackKeyOf(ms) {
    if (!ms || !ms.name) return '';
    return [
      ms.sourceKind,
      ms.trackId || '',
      ms.url || '',
      ms.name,
      Number(ms.duration).toFixed(3),
    ].join('|');
  }

  function segmentKeyOf(segment) {
    if (!segment) return '0|0';
    return `${Number(segment.start).toFixed(3)}|${Number(segment.end).toFixed(3)}`;
  }

  /* ------------------------------------------------------------------ *
   *  Stage 6 — timed lyrics, poetic text and floating captions
   * ------------------------------------------------------------------ */

  function sourceDocFor(ms) {
    if (!ms || !ms.name) return null;
    if (ms.sourceKind === 'custom') {
      if (customLyricDoc && customLyricDoc.url === ms.url) return customLyricDoc;
      return null;
    }
    if (ms.sourceKind === 'builtin') {
      const override = builtinLyricOverrides.get(ms.trackId);
      if (override) return override;
      return getPoeticText(ms.trackId, ms.title || ms.name);
    }
    return null;
  }

  function currentAudioPosition(ms) {
    if (!ms) return 0;
    const raw = ms.previewing ? ms.previewTime : ms.audioTime;
    return Number.isFinite(raw) ? Math.max(0, raw) : 0;
  }

  function clearCaptionAnnouncement() {
    announceSeq += 1;
    if (captionAnnounceTimer !== null) {
      clearTimeout(captionAnnounceTimer);
      captionAnnounceTimer = null;
    }
  }

  function captionKindLabel(kind) {
    if (kind === 'poetic') return POETIC_TEXT_LABEL;
    if (kind === 'lrc') return 'Timed lyrics · LRC';
    return 'Timed lyrics · TXT';
  }

  function sortedCaptionLines(doc) {
    if (!doc || !Array.isArray(doc.lines)) return [];
    if (captionSortCache.linesRef !== doc.lines) {
      captionSortCache = {
        linesRef: doc.lines,
        sorted: sortedTimedLines(doc.lines),
      };
    }
    return captionSortCache.sorted;
  }

  function writeCaptionHalves(leftEl, rightEl, halves) {
    if (!leftEl || !rightEl) return;
    if (leftEl.textContent !== halves.left) leftEl.textContent = halves.left;
    if (rightEl.textContent !== halves.right) rightEl.textContent = halves.right;
  }

  function replayCaptionAnimation(element, className) {
    if (!element) return;
    element.classList.remove(className);
    /* Restart the subtle entrance/exit on each line change. */
    void element.offsetWidth;
    element.classList.add(className);
  }

  function clearCaptionText() {
    const empty = { left: '', right: '' };
    els.captionsKind.textContent = '';
    writeCaptionHalves(els.captionsPrevLeft, els.captionsPrevRight, empty);
    writeCaptionHalves(els.captionsActiveLeft, els.captionsActiveRight, empty);
    writeCaptionHalves(els.captionsNextLeft, els.captionsNextRight, empty);
    writeCaptionHalves(els.captionsGhostLeft, els.captionsGhostRight, empty);
    els.captionsPrev.hidden = true;
    els.captionsNext.hidden = true;
    els.captionsActiveWrap.hidden = true;
    els.captionsActive.classList.remove('is-entering');
    els.captionsGhost.classList.remove('is-leaving');
    els.captionsPrev.classList.remove('is-refreshing');
    els.captionsNext.classList.remove('is-refreshing');
  }

  function updateCaptions(ms) {
    const doc = sourceDocFor(ms);
    const sortedLines = doc ? sortedCaptionLines(doc) : [];
    const available = sortedLines.length > 0;
    captionsAvailable = available;
    const show = Boolean(available && captionsEnabled);

    if (els.captionsToggle) {
      els.captionsToggle.hidden = !available;
      els.captionsToggle.setAttribute('aria-pressed', String(captionsEnabled));
      els.captionsToggle.setAttribute(
        'aria-label',
        captionsEnabled ? 'Hide captions' : 'Show captions',
      );
      els.captionsToggle.title = captionsEnabled
        ? 'Hide captions (C)'
        : 'Show captions (C)';
    }

    if (!els.captionsLayer) return;

    if (!show) {
      if (!els.captionsLayer.hidden || lastCaptionKey) {
        els.captionsLayer.hidden = true;
        clearCaptionText();
      }
      lastCaptionKey = '';
      lastCaptionActiveKey = '';
      lastCaptionPrevText = '';
      lastCaptionNextText = '';
      clearCaptionAnnouncement();
      if (els.captionsLive) els.captionsLive.textContent = '';
      return;
    }

    const kindText = captionKindLabel(doc.kind);
    const audioTime = currentAudioPosition(ms);
    const resolved = resolveSortedTimedLines(sortedLines, audioTime);
    const prevText = resolved.previous ? resolved.previous.text : '';
    const activeText = resolved.active ? resolved.active.text : '';
    const nextText = resolved.upcoming ? resolved.upcoming.text : '';
    const activeKey = resolved.active
      ? `${doc.uid}|${resolved.active.id}|${resolved.active.text}`
      : `${doc.uid}|none`;
    const visualKey = `${doc.uid}|${kindText}|${prevText}|${activeKey}|${nextText}`;

    els.captionsLayer.hidden = false;
    els.captionsLayer.dataset.kind = doc.kind || 'lyrics';

    if (visualKey === lastCaptionKey) return;

    const activeChanged = activeKey !== lastCaptionActiveKey;
    lastCaptionKey = visualKey;

    const prevHalves = splitLyricHalves(prevText);
    const activeHalves = splitLyricHalves(activeText);
    const nextHalves = splitLyricHalves(nextText);
    const longestHalf = Math.max(
      prevHalves.left.length,
      prevHalves.right.length,
      activeHalves.left.length,
      activeHalves.right.length,
      nextHalves.left.length,
      nextHalves.right.length,
    );
    els.captionsLayer.dataset.density = longestHalf > 42 ? 'dense' : 'normal';

    if (els.captionsKind.textContent !== kindText) {
      els.captionsKind.textContent = kindText;
    }

    if (prevText !== lastCaptionPrevText) {
      writeCaptionHalves(els.captionsPrevLeft, els.captionsPrevRight, prevHalves);
      els.captionsPrev.hidden = !prevText;
      if (prevText && !reduceMotion) {
        replayCaptionAnimation(els.captionsPrev, 'is-refreshing');
      } else {
        els.captionsPrev.classList.remove('is-refreshing');
      }
      lastCaptionPrevText = prevText;
    }

    if (nextText !== lastCaptionNextText) {
      writeCaptionHalves(els.captionsNextLeft, els.captionsNextRight, nextHalves);
      els.captionsNext.hidden = !nextText;
      if (nextText && !reduceMotion) {
        replayCaptionAnimation(els.captionsNext, 'is-refreshing');
      } else {
        els.captionsNext.classList.remove('is-refreshing');
      }
      lastCaptionNextText = nextText;
    }

    if (activeChanged) {
      lastCaptionActiveKey = activeKey;
      const previousLeft = els.captionsActiveLeft.textContent;
      const previousRight = els.captionsActiveRight.textContent;
      const hadActive = Boolean(previousLeft || previousRight);

      writeCaptionHalves(
        els.captionsActiveLeft,
        els.captionsActiveRight,
        activeHalves,
      );
      els.captionsActiveWrap.hidden = !activeText;

      if (!reduceMotion && activeText) {
        replayCaptionAnimation(els.captionsActive, 'is-entering');
      } else {
        els.captionsActive.classList.remove('is-entering');
      }

      /* Fade the outgoing line away while the new halves converge inward. */
      els.captionsGhost.classList.remove('is-leaving');
      if (!reduceMotion && activeText && hadActive) {
        writeCaptionHalves(els.captionsGhostLeft, els.captionsGhostRight, {
          left: previousLeft,
          right: previousRight,
        });
        replayCaptionAnimation(els.captionsGhost, 'is-leaving');
      } else {
        writeCaptionHalves(els.captionsGhostLeft, els.captionsGhostRight, {
          left: '',
          right: '',
        });
      }

      clearCaptionAnnouncement();
      if (!resolved.active || !activeText) {
        if (els.captionsLive) els.captionsLive.textContent = '';
      } else {
        if (els.captionsLive) els.captionsLive.textContent = '';
        const prefix =
          doc.kind === 'poetic' ? `${POETIC_TEXT_LABEL}: ` : 'Lyrics: ';
        const message = `${prefix}${activeText}`;
        const token = ++announceSeq;
        captionAnnounceTimer = window.setTimeout(() => {
          captionAnnounceTimer = null;
          if (token !== announceSeq) return;
          if (!captionsEnabled || !captionsAvailable) return;
          if (els.captionsLive) els.captionsLive.textContent = message;
        }, 220);
      }
    }
  }

  function makeLyricButton(action, index, label, text, disabled = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'cinema-lyric-line__btn';
    button.dataset.lyricAction = action;
    button.dataset.lineIndex = String(index);
    button.textContent = text;
    button.setAttribute('aria-label', label);
    button.disabled = Boolean(disabled);
    return button;
  }

  function buildLyricsEditor(doc, ms) {
    if (!els.musicLyricsLines) return;
    els.musicLyricsLines.textContent = '';
    if (!doc || doc.kind === 'poetic') return;
    const fragment = document.createDocumentFragment();
    doc.lines.forEach((line, index) => {
      const row = document.createElement('li');
      row.className = 'cinema-lyric-line';
      row.dataset.lyricLine = String(index);

      const num = document.createElement('span');
      num.className = 'cinema-lyric-line__num';
      num.textContent = String(index + 1).padStart(2, '0');
      num.setAttribute('aria-hidden', 'true');

      const text = document.createElement('span');
      text.className = 'cinema-lyric-line__text';
      text.textContent = line.text;

      const controls = document.createElement('div');
      controls.className = 'cinema-lyric-line__controls';

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'cinema-lyric-line__time';
      input.inputMode = 'decimal';
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.placeholder = 'm:ss.xx';
      input.dataset.lyricTime = String(index);
      const hasTime = Number.isFinite(line.time);
      input.value = hasTime ? formatTimestamp(line.time) : '';
      const preview =
        line.text.length > 64
          ? `${line.text.slice(0, 61).trimEnd()}…`
          : line.text;
      input.setAttribute(
        'aria-label',
        `Timestamp for line ${index + 1}: ${preview}`,
      );
      input.title = 'Type m:ss.xx, leave empty to clear, or use Arrow Up/Down to nudge';

      const stamp = makeLyricButton(
        'stamp',
        index,
        `Stamp line ${index + 1} at the current audio position`,
        'Stamp',
      );
      const back = makeLyricButton(
        'nudge-back',
        index,
        `Nudge line ${index + 1} earlier by 0.1 seconds`,
        '−0.1',
        !hasTime,
      );
      const forward = makeLyricButton(
        'nudge-forward',
        index,
        `Nudge line ${index + 1} later by 0.1 seconds`,
        '+0.1',
        !hasTime,
      );
      stamp.title = 'Stamp at current audio time';
      back.title = 'Earlier 0.1 s';
      forward.title = 'Later 0.1 s';

      controls.append(input, stamp, back, forward);
      row.append(num, text, controls);
      fragment.append(row);
    });
    els.musicLyricsLines.append(fragment);
  }

  function activeLyricContext() {
    const ms = lastMusicSnapshot || (music ? music.snapshot() : null);
    const doc = sourceDocFor(ms);
    if (!ms || !doc || doc.kind === 'poetic') return null;
    return { ms, doc };
  }

  function updateLyricRow(index, time) {
    if (!els.musicLyricsLines) return;
    const row = els.musicLyricsLines.children[index];
    if (!row) return;
    const input = row.querySelector('[data-lyric-time]');
    const hasTime = Number.isFinite(time);
    if (input) {
      input.value = hasTime ? formatTimestamp(time) : '';
    }
    const nudgeButtons = row.querySelectorAll(
      '[data-lyric-action="nudge-back"], [data-lyric-action="nudge-forward"]',
    );
    for (const button of nudgeButtons) button.disabled = !hasTime;
  }

  function applyLineTimeChange(index, nextLines, message, error = false) {
    const context = activeLyricContext();
    if (!context) return;
    const { doc } = context;
    if (nextLines !== doc.lines) {
      doc.lines = nextLines;
      doc.revision = (Number(doc.revision) || 0) + 1;
    }
    const line = doc.lines[index];
    updateLyricRow(index, line ? line.time : null);
    lyricsNotice = { text: message, error: Boolean(error) };
    sync();
  }

  function stampLyricLine(index) {
    const context = activeLyricContext();
    if (!context) return;
    const { ms, doc } = context;
    const line = doc.lines[index];
    if (!line) return;
    const position = currentAudioPosition(ms);
    const next = stampLineTimestamp(doc.lines, index, position, ms.duration);
    const updated = next[index] || line;
    const finalTime = Number.isFinite(updated.time)
      ? updated.time
      : Math.min(Math.max(0, position), Number(ms.duration) || position);
    applyLineTimeChange(
      index,
      next,
      `Line ${index + 1} stamped at ${formatTimestamp(finalTime)}.`,
    );
  }

  function nudgeLyricLine(index, delta) {
    const context = activeLyricContext();
    if (!context) return;
    const { ms, doc } = context;
    const line = doc.lines[index];
    if (!line) return;
    if (!Number.isFinite(line.time)) {
      lyricsNotice = {
        text: `Line ${index + 1} needs a timestamp first — type one or press Stamp.`,
        error: true,
      };
      sync();
      return;
    }
    const next = nudgeLineTimestamp(doc.lines, index, delta, ms.duration);
    const updated = next[index] || line;
    if (next === doc.lines) {
      lyricsNotice = {
        text: `Line ${index + 1} is already at ${formatTimestamp(line.time)}.`,
        error: false,
      };
      sync();
      return;
    }
    applyLineTimeChange(
      index,
      next,
      `Line ${index + 1} nudged to ${formatTimestamp(updated.time)}.`,
    );
  }

  function nudgeLyricLineFromInput(input, delta) {
    const context = activeLyricContext();
    if (!context) return;
    const { ms, doc } = context;
    const index = Number(input.dataset.lyricTime);
    if (!Number.isInteger(index) || !doc.lines[index]) return;
    const line = doc.lines[index];
    const raw = input.value.trim();
    if (!raw) {
      nudgeLyricLine(index, delta);
      return;
    }
    const parsed = parseTimestamp(raw);
    if (parsed === null) {
      input.value = Number.isFinite(line.time) ? formatTimestamp(line.time) : '';
      lyricsNotice = {
        text: `Enter a timestamp like 0:12.40 for line ${index + 1}.`,
        error: true,
      };
      sync();
      return;
    }
    const baseLines = setLineTimestamp(doc.lines, index, parsed, ms.duration);
    const next = nudgeLineTimestamp(baseLines, index, delta, ms.duration);
    const updated = next[index] || baseLines[index] || line;
    if (next === baseLines && baseLines === doc.lines) {
      lyricsNotice = {
        text: `Line ${index + 1} is already at ${formatTimestamp(updated.time)}.`,
        error: false,
      };
      sync();
      return;
    }
    applyLineTimeChange(
      index,
      next,
      `Line ${index + 1} nudged to ${formatTimestamp(updated.time)}.`,
    );
  }

  function commitLyricInput(input) {
    const context = activeLyricContext();
    if (!context) return;
    const { ms, doc } = context;
    const index = Number(input.dataset.lyricTime);
    if (!Number.isInteger(index) || !doc.lines[index]) return;
    const line = doc.lines[index];
    const raw = input.value.trim();
    if (!raw) {
      const next = setLineTimestamp(doc.lines, index, null, ms.duration);
      const updated = next[index] || { ...line, time: null };
      applyLineTimeChange(
        index,
        next,
        `Line ${index + 1} timestamp cleared.`,
      );
      updateLyricRow(index, updated.time);
      return;
    }
    const parsed = parseTimestamp(raw);
    if (parsed === null) {
      input.value = Number.isFinite(line.time) ? formatTimestamp(line.time) : '';
      lyricsNotice = {
        text: `Enter a timestamp like 0:12.40 for line ${index + 1}.`,
        error: true,
      };
      sync();
      return;
    }
    const next = setLineTimestamp(doc.lines, index, parsed, ms.duration);
    const updated = next[index] || { ...line, time: parsed };
    applyLineTimeChange(
      index,
      next,
      `Line ${index + 1} set to ${formatTimestamp(updated.time)}.`,
    );
  }

  function describeImportedDoc(doc) {
    const meta = doc.metadata || {};
    const parts = [];
    if (doc.fileName) parts.push(doc.fileName);
    if (doc.kind === 'lrc') {
      const title = meta.ti || meta.title || '';
      const artist = meta.ar || meta.artist || '';
      if (title || artist) {
        parts.push([title, artist].filter(Boolean).join(' — '));
      }
      const timed = timedLineCount(doc.lines);
      parts.push(`${timed} timed ${timed === 1 ? 'line' : 'lines'}`);
      if (Number.isFinite(doc.offsetMs) && doc.offsetMs !== 0) {
        const sign = doc.offsetMs > 0 ? '+' : '';
        parts.push(`offset ${sign}${doc.offsetMs} ms applied`);
      }
      return parts.join(' · ');
    }
    const timed = timedLineCount(doc.lines);
    const total = doc.lines.length;
    if (timed === 0) {
      parts.push(`${total} ${total === 1 ? 'line' : 'lines'} · not timed yet`);
    } else if (timed === total) {
      parts.push(`All ${total} ${total === 1 ? 'line' : 'lines'} timed`);
    } else {
      parts.push(`${timed} of ${total} lines timed`);
    }
    return parts.join(' · ');
  }

  function updateLyricsPanel(ms, force = false) {
    if (!els.musicLyrics) return;
    const hasTrack = Boolean(ms && ms.name);
    if (!hasTrack) {
      if (lastLyricsTrackKey !== '') {
        lastLyricsTrackKey = '';
        lastLyricsPanelKey = '';
        lyricsEditorKey = '';
        lyricsNotice = { text: '', error: false };
        lyricsBusy = false;
        lyricLoadToken += 1;
        clearCaptionAnnouncement();
      }
      return;
    }

    const trackKey = trackKeyOf(ms);
    if (trackKey !== lastLyricsTrackKey) {
      lastLyricsTrackKey = trackKey;
      lastLyricsPanelKey = '';
      lyricsEditorKey = '';
      lyricsNotice = { text: '', error: false };
      lyricsBusy = false;
      lyricLoadToken += 1;
      clearCaptionAnnouncement();
    }

    if (
      ms.sourceKind === 'custom' &&
      customLyricDoc &&
      customLyricDoc.url !== ms.url
    ) {
      /* A different MP3 replaced the custom track; drop its old lyrics. */
      customLyricDoc = null;
      lyricsNotice = { text: '', error: false };
      lastCaptionKey = '';
      lastCaptionActiveKey = '';
    }

    const doc = sourceDocFor(ms);
    const kind = doc ? doc.kind : 'none';
    const timed = doc ? timedLineCount(doc.lines) : 0;
    const loadingMusic = Boolean(ms.loading);
    const revision = doc && Number.isFinite(doc.revision) ? doc.revision : 0;
    const noticeText = lyricsNotice.text || '';
    const noticeError = Boolean(lyricsNotice.error);
    const panelKey = [
      trackKey,
      kind,
      doc ? doc.uid : '',
      revision,
      timed,
      loadingMusic,
      lyricsBusy,
      noticeText,
      noticeError,
    ].join('|');
    if (!force && panelKey === lastLyricsPanelKey) return;
    lastLyricsPanelKey = panelKey;

    const builtin = ms.sourceKind === 'builtin';
    const custom = ms.sourceKind === 'custom';
    const showEditor = Boolean(doc && doc.kind !== 'poetic');
    const showPoetic = Boolean(builtin && doc && doc.kind !== 'poetic');
    const showClear = Boolean(custom && doc);

    const badge = !doc
      ? 'No text yet'
      : doc.kind === 'poetic'
        ? POETIC_TEXT_LABEL
        : doc.kind === 'lrc'
          ? 'Lyrics · LRC'
          : 'Lyrics · TXT';
    els.musicLyricsBadge.textContent = badge;
    els.musicLyricsBadge.dataset.kind = doc ? doc.kind : 'none';

    let note = '';
    if (!doc) {
      note =
        'Import an .lrc file for timed lyrics, or a .txt file and stamp each line against the audio.';
    } else if (doc.kind === 'poetic') {
      note = `${doc.note} ${timed} lines aligned to the 48 s soundtrack.`;
    } else {
      note = describeImportedDoc(doc);
      if (doc.kind === 'txt' && timed === 0) {
        note += ' · Stamp or edit timestamps below to enable captions.';
      }
    }
    els.musicLyricsNote.textContent = note;

    const busy = lyricsBusy || loadingMusic;
    if (els.musicLyricsImport) els.musicLyricsImport.disabled = busy;
    if (els.musicLyricsInput) els.musicLyricsInput.disabled = busy;
    if (els.musicLyricsPoetic) {
      els.musicLyricsPoetic.hidden = !showPoetic;
      els.musicLyricsPoetic.disabled = busy;
    }
    if (els.musicLyricsClear) {
      els.musicLyricsClear.hidden = !showClear;
      els.musicLyricsClear.disabled = busy;
    }

    if (els.musicLyricsStatus) {
      els.musicLyricsStatus.hidden = !noticeText;
      els.musicLyricsStatus.textContent = noticeText;
      els.musicLyricsStatus.classList.toggle('is-error', noticeError);
    }

    if (els.musicLyricsEditor) els.musicLyricsEditor.hidden = !showEditor;

    const nextEditorKey = `${trackKey}|${doc ? doc.uid : 'none'}|${kind}`;
    if (nextEditorKey !== lyricsEditorKey) {
      lyricsEditorKey = nextEditorKey;
      buildLyricsEditor(showEditor ? doc : null, ms);
    }
  }

  async function importLyricsFile(file) {
    if (!file || lyricsBusy) return;
    const name = typeof file.name === 'string' ? file.name : '';
    if (!/\.(lrc|txt)$/i.test(name)) {
      lyricsNotice = {
        text: 'Choose an .lrc timed-lyrics file or a .txt lyrics file.',
        error: true,
      };
      sync();
      return;
    }
    const snapshot = lastMusicSnapshot || (music ? music.snapshot() : null);
    if (!snapshot || !snapshot.name) return;
    const targetKey = trackKeyOf(snapshot);
    const targetSource = snapshot.sourceKind;
    const targetUrl = snapshot.url || '';
    const targetTrackId = snapshot.trackId || '';
    const token = ++lyricLoadToken;
    lyricsBusy = true;
    lyricsNotice = { text: `Reading ${name || 'lyrics file'}…`, error: false };
    sync();

    let text = '';
    try {
      if (Number.isFinite(file.size) && file.size > LYRICS_MAX_FILE_BYTES) {
        const tooLarge = new Error('lyrics-too-large');
        tooLarge.code = 'too-large';
        throw tooLarge;
      }
      text = await readLyricsFileText(file);
    } catch (error) {
      if (token !== lyricLoadToken) return;
      lyricsBusy = false;
      lyricsNotice = {
        text:
          error && error.code === 'too-large'
            ? 'That lyrics file is too large. Choose a file under 512 KB.'
            : 'Could not read that lyrics file. Try choosing it again.',
        error: true,
      };
      sync();
      return;
    }

    if (token !== lyricLoadToken) return;
    const current = music ? music.snapshot() : lastMusicSnapshot;
    if (!current || !current.name || trackKeyOf(current) !== targetKey) {
      if (token === lyricLoadToken) {
        lyricsBusy = false;
        sync();
      }
      return;
    }

    const parsed = parseLyricsFile(name, text);
    lyricsBusy = false;
    if (!parsed.ok) {
      lyricsNotice = {
        text: parsed.message || 'Could not read that lyrics file.',
        error: true,
      };
      sync();
      return;
    }

    const doc = {
      uid: ++lyricDocSeq,
      kind: parsed.kind,
      fileName: parsed.fileName,
      metadata: parsed.metadata || {},
      offsetMs: Number(parsed.offsetMs) || 0,
      lines: parsed.lines,
      revision: 0,
      url: targetSource === 'custom' ? targetUrl : '',
    };
    if (targetSource === 'custom') {
      customLyricDoc = doc;
    } else if (targetSource === 'builtin') {
      builtinLyricOverrides.set(targetTrackId, doc);
    }
    const timed = timedLineCount(doc.lines);
    if (doc.kind === 'lrc') {
      lyricsNotice = {
        text: `Imported ${name} · ${timed} timed ${timed === 1 ? 'line' : 'lines'}.`,
        error: false,
      };
    } else if (timed > 0) {
      lyricsNotice = {
        text: `Imported ${name} · ${timed} of ${doc.lines.length} lines timed.`,
        error: false,
      };
    } else {
      lyricsNotice = {
        text: `Imported ${name} · ${doc.lines.length} ${doc.lines.length === 1 ? 'line' : 'lines'}. Stamp or edit timestamps to enable captions.`,
        error: false,
      };
    }
    lastCaptionKey = '';
    lastCaptionActiveKey = '';
    sync(true);
  }

  function toggleCaptions() {
    if (!captionsAvailable) return;
    captionsEnabled = !captionsEnabled;
    sync(true);
  }

  function isTextEntryTarget(target) {
    if (!(target instanceof Element)) return false;
    if (target.isContentEditable) return true;
    const tag = target.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT') {
      const type = (target.getAttribute('type') || 'text').toLowerCase();
      return !['range', 'button', 'checkbox', 'radio', 'file', 'submit', 'reset'].includes(
        type,
      );
    }
    return false;
  }

  function minSegmentFor(ms) {
    const duration = ms && Number.isFinite(ms.duration) ? ms.duration : 0;
    return Math.min(MIN_SEGMENT_LENGTH, Math.max(0, duration));
  }

  function isDraftFullTrack(ms) {
    const duration = ms && Number.isFinite(ms.duration) ? ms.duration : 0;
    return (
      duration > 0 &&
      Math.abs(segmentDraft.start) < 1e-4 &&
      Math.abs(segmentDraft.end - duration) < 1e-4
    );
  }

  function draftMatchesApplied(ms) {
    if (!ms || !ms.segment) return true;
    return (
      Math.abs(segmentDraft.start - ms.segment.start) < 1e-4 &&
      Math.abs(segmentDraft.end - ms.segment.end) < 1e-4
    );
  }

  function drawWaveform(ms) {
    const canvas = els.musicWaveCanvas;
    const wrap = els.musicWaveWrap;
    if (!canvas || !wrap) return;
    if (!ms || !ms.segmentEditable) return;
    let ctx = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      ctx = null;
    }
    if (!ctx) return;

    const cssWidth = Math.max(1, Math.round(wrap.clientWidth || 0));
    const cssHeight = Math.max(1, Math.round(wrap.clientHeight || 68));
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    const pixelWidth = Math.round(cssWidth * dpr);
    const pixelHeight = Math.round(cssHeight * dpr);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const width = cssWidth;
    const height = cssHeight;
    ctx.clearRect(0, 0, width, height);

    const duration = Math.max(0.001, Number(ms.duration) || 0.001);
    const startFrac = clampNumber(segmentDraft.start / duration, 0, 1);
    const endFrac = clampNumber(segmentDraft.end / duration, 0, 1);
    const startX = startFrac * width;
    const endX = endFrac * width;

    ctx.fillStyle = 'rgba(6, 14, 34, 0.42)';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = 'rgba(110, 179, 255, 0.13)';
    ctx.fillRect(startX, 0, Math.max(1, endX - startX), height);

    const bins =
      waveformState.key === trackKeyOf(ms) && waveformState.status === 'ready'
        ? waveformState.bins
        : [];
    const center = height / 2;
    if (bins.length > 0) {
      const slot = width / bins.length;
      const barWidth = Math.max(1, Math.min(4, slot * 0.62));
      for (let i = 0; i < bins.length; i += 1) {
        const x = (i + 0.5) * slot;
        const selected = x >= startX && x <= endX;
        const amplitude = Math.max(0.02, bins[i]);
        const barHeight = Math.max(1.5, amplitude * (height - 14));
        ctx.fillStyle = selected
          ? 'rgba(186, 228, 255, 0.88)'
          : 'rgba(136, 182, 236, 0.25)';
        ctx.fillRect(x - barWidth / 2, center - barHeight / 2, barWidth, barHeight);
      }
    } else {
      ctx.strokeStyle =
        waveformState.status === 'error'
          ? 'rgba(255, 208, 160, 0.35)'
          : 'rgba(148, 205, 255, 0.24)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(0, center + 0.5);
      ctx.lineTo(width, center + 0.5);
      ctx.stroke();
      ctx.setLineDash([]);
      if (waveformState.status === 'loading') {
        const shimmerWidth = Math.min(width, Math.max(24, width * 0.18));
        const phase = (Date.now() % 1600) / 1600;
        const shimmerX = clampNumber(phase * (width + shimmerWidth) - shimmerWidth, 0, width);
        const gradient = ctx.createLinearGradient(
          shimmerX,
          0,
          shimmerX + shimmerWidth,
          0,
        );
        gradient.addColorStop(0, 'rgba(169, 220, 255, 0)');
        gradient.addColorStop(0.5, 'rgba(169, 220, 255, 0.16)');
        gradient.addColorStop(1, 'rgba(169, 220, 255, 0)');
        ctx.fillStyle = gradient;
        ctx.fillRect(shimmerX, 0, shimmerWidth, height);
      }
    }

    if (startX > 0.5) {
      ctx.fillStyle = 'rgba(231, 245, 255, 0.72)';
      ctx.fillRect(Math.round(startX) - 1, 0, 1, height);
    }
    if (endX < width - 0.5) {
      ctx.fillStyle = 'rgba(231, 245, 255, 0.72)';
      ctx.fillRect(Math.round(endX), 0, 1, height);
    }

    if (ms.previewing) {
      const previewX = clampNumber((ms.previewTime / duration) * width, 0, width);
      ctx.fillStyle = 'rgba(255, 222, 184, 0.95)';
      ctx.fillRect(Math.round(previewX) - 1, 0, 2, height);
      ctx.fillStyle = 'rgba(255, 222, 184, 0.24)';
      ctx.fillRect(Math.round(previewX) - 4, 0, 8, height);
    }

    const label =
      waveformState.status === 'error'
        ? 'Waveform unavailable for this MP3. Use the start and end sliders.'
        : `Audio waveform, ${formatTrackDuration(ms.duration)} track. Selected segment ${formatSegmentTime(segmentDraft.start)} to ${formatSegmentTime(segmentDraft.end)}.`;
    canvas.setAttribute('aria-label', label);
  }

  function ensureWaveform(ms) {
    if (!ms || !ms.segmentEditable) {
      waveformState = { key: '', token: 0, status: 'idle', bins: [] };
      if (els.musicWaveNote) {
        els.musicWaveNote.hidden = true;
        els.musicWaveNote.textContent = '';
      }
      return;
    }
    const key = trackKeyOf(ms);
    if (waveformState.key === key) return;
    const token = ++waveformTokenSeq;
    waveformState = { key, token, status: 'loading', bins: [] };
    if (els.musicWaveNote) {
      els.musicWaveNote.hidden = true;
      els.musicWaveNote.textContent = '';
    }
    drawWaveform(ms);

    const file =
      typeof music.getActiveFile === 'function' ? music.getActiveFile() : null;
    if (!file) {
      waveformState = { key, token, status: 'error', bins: [] };
      if (els.musicWaveNote) {
        els.musicWaveNote.hidden = false;
        els.musicWaveNote.textContent =
          'Waveform unavailable. Start and end sliders remain available.';
      }
      if (lastMusicSnapshot) drawWaveform(lastMusicSnapshot);
      return;
    }

    decodeWaveformFile(file)
      .then((bins) => {
        if (waveformState.token !== token) return;
        waveformState = { key, token, status: 'ready', bins };
        if (els.musicWaveNote) {
          els.musicWaveNote.hidden = true;
          els.musicWaveNote.textContent = '';
        }
        if (lastMusicSnapshot) drawWaveform(lastMusicSnapshot);
      })
      .catch(() => {
        if (waveformState.token !== token) return;
        waveformState = { key, token, status: 'error', bins: [] };
        if (els.musicWaveNote) {
          els.musicWaveNote.hidden = false;
          els.musicWaveNote.textContent =
            'Waveform unavailable. Start and end sliders remain available.';
        }
        if (lastMusicSnapshot) drawWaveform(lastMusicSnapshot);
      });
  }

  function ensureDraft(ms) {
    if (!ms || !ms.name) {
      draftTrackKey = '';
      draftAppliedKey = '';
      segmentDraft = { start: 0, end: 0 };
      segmentNotice = { text: '', error: false };
      ensureWaveform(null);
      return;
    }
    const key = trackKeyOf(ms);
    const applied = segmentKeyOf(ms.segment);
    if (key !== draftTrackKey) {
      draftTrackKey = key;
      draftAppliedKey = applied;
      segmentDraft = {
        start: ms.segment ? ms.segment.start : 0,
        end: ms.segment ? ms.segment.end : 0,
      };
      segmentNotice = { text: '', error: false };
      lastPreviewDraw = -1;
      ensureWaveform(ms);
    } else if (applied !== draftAppliedKey) {
      draftAppliedKey = applied;
      segmentDraft = {
        start: ms.segment ? ms.segment.start : 0,
        end: ms.segment ? ms.segment.end : 0,
      };
      lastPreviewDraw = -1;
    }
  }

  function renderDraftControls(ms) {
    const editable = Boolean(ms && ms.name && ms.segmentEditable);
    els.musicSegment.hidden = !editable;
    if (!editable) return;

    const duration = Math.max(0, Number(ms.duration) || 0);
    const minLength = minSegmentFor(ms);
    const checked = validateSegment(segmentDraft.start, segmentDraft.end, duration);
    const loading = Boolean(ms.loading);
    const previewing = Boolean(ms.previewing);
    const ignored = Boolean(ms.segmentIgnored);

    const startText = formatSegmentTime(segmentDraft.start);
    const endText = formatSegmentTime(segmentDraft.end);
    const lengthText = formatSegmentTime(Math.max(0, segmentDraft.end - segmentDraft.start));
    els.musicSegmentStartLabel.textContent = startText;
    els.musicSegmentEndLabel.textContent = endText;
    els.musicSegmentDurationLabel.textContent = lengthText;

    const maxStart = Math.max(0, Math.min(duration, segmentDraft.end - minLength));
    const minEnd = Math.min(duration, segmentDraft.start + minLength);
    els.musicSegmentStart.min = '0';
    els.musicSegmentStart.max = String(Math.round(maxStart * 100) / 100);
    els.musicSegmentStart.step = '0.05';
    const startValue = String(Math.round(segmentDraft.start * 100) / 100);
    if (els.musicSegmentStart.value !== startValue) {
      els.musicSegmentStart.value = startValue;
    }
    els.musicSegmentStart.style.setProperty(
      '--volume',
      `${duration > 0 ? clampNumber((segmentDraft.start / duration) * 100, 0, 100) : 0}%`,
    );
    els.musicSegmentStart.setAttribute(
      'aria-valuetext',
      `${startText} of ${formatTrackDuration(duration)}`,
    );
    els.musicSegmentStart.setAttribute('aria-valuemax', String(Math.round(maxStart * 100) / 100));

    els.musicSegmentEnd.min = String(Math.round(minEnd * 100) / 100);
    els.musicSegmentEnd.max = String(Math.round(duration * 100) / 100);
    els.musicSegmentEnd.step = '0.05';
    const endValue = String(Math.round(segmentDraft.end * 100) / 100);
    if (els.musicSegmentEnd.value !== endValue) {
      els.musicSegmentEnd.value = endValue;
    }
    els.musicSegmentEnd.style.setProperty(
      '--volume',
      `${duration > 0 ? clampNumber((segmentDraft.end / duration) * 100, 0, 100) : 0}%`,
    );
    els.musicSegmentEnd.setAttribute(
      'aria-valuetext',
      `${endText} of ${formatTrackDuration(duration)}`,
    );
    els.musicSegmentEnd.setAttribute('aria-valuemin', String(Math.round(minEnd * 100) / 100));

    els.musicSegmentIgnored.hidden = !ignored;
    els.musicSegmentIgnored.textContent =
      ms.arrangement === 'continuous'
        ? 'Ignored in Continuous mode'
        : 'Saved for Cinematic modes';

    const disableSelection = loading || !checked.ok;
    els.musicSegmentPreview.disabled =
      loading || reduceMotion || (!checked.ok && !previewing);
    els.musicSegmentPreview.setAttribute('aria-pressed', String(previewing));
    els.musicSegmentPreview.dataset.previewing = String(previewing);
    els.musicSegmentPreviewLabel.textContent = previewing ? 'Stop preview' : 'Preview';
    els.musicSegmentPreview.setAttribute(
      'aria-label',
      previewing ? 'Stop segment preview' : 'Preview selected segment',
    );
    els.musicSegmentApply.disabled = disableSelection;
    els.musicSegmentReset.disabled =
      loading ||
      !checked.ok ||
      (isDraftFullTrack(ms) && draftMatchesApplied(ms));

    let statusText = '';
    let statusError = false;
    if (previewing) {
      statusText = `Previewing ${formatSegmentTime(ms.previewStart)}–${formatSegmentTime(ms.previewEnd)}`;
    } else if (!checked.ok) {
      statusText = checked.message;
      statusError = true;
    } else if (reduceMotion) {
      statusText = 'Preview is paused while reduced motion is on.';
    } else if (segmentNotice.text) {
      statusText = segmentNotice.text;
      statusError = Boolean(segmentNotice.error);
    } else if (!draftMatchesApplied(ms)) {
      statusText = 'Selection not applied yet — Preview or Apply.';
    }
    els.musicSegmentStatus.textContent = statusText;
    els.musicSegmentStatus.hidden = !statusText;
    els.musicSegmentStatus.classList.toggle('is-error', statusError);

    drawWaveform(ms);
  }

  function updateSegmentLive(ms) {
    if (!ms || !ms.segmentEditable) return;
    if (!ms.previewing) return;
    const now = Number(ms.previewTime) || 0;
    if (Math.abs(now - lastPreviewDraw) < 0.035) return;
    lastPreviewDraw = now;
    drawWaveform(ms);
    if (waveformState.status === 'loading') renderDraftControls(ms);
  }

  function fullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  function fullscreenActive() {
    return fullscreenElement() === host;
  }

  function panelTriggerForMode(mode) {
    if (mode === 'speed') return els.speedToggle || els.panelToggle;
    if (mode === 'view') return els.viewToggle || els.panelToggle;
    return els.panelToggle;
  }

  function setPanelMode(mode) {
    panelMode = mode === 'speed' || mode === 'view' ? mode : 'scenes';
    if (els.panel) {
      els.panel.dataset.panelMode = panelMode;
      els.panel.setAttribute(
        'aria-label',
        panelMode === 'speed'
          ? 'Playback speed'
          : panelMode === 'view'
            ? 'View options'
            : 'Scenes and transport',
      );
    }
    root.dataset.panelMode = panelMode;
    for (const section of els.panelSections) {
      section.hidden = section.dataset.panelSection !== panelMode;
    }
    for (const trigger of els.panelTriggers) {
      trigger.setAttribute(
        'aria-expanded',
        String(panelOpen && trigger.dataset.panelTrigger === panelMode),
      );
    }
  }

  function setPanelOpen(open, { restoreFocus = true } = {}) {
    const nextOpen = Boolean(open);
    const trigger = panelTriggerForMode(panelMode);
    if (nextOpen && visualPanelOpen) {
      if (els.visualPanel && els.visualPanel.contains(document.activeElement)) {
        if (trigger === els.panelToggle) {
          els.panelToggle.focus({ preventScroll: true });
        } else {
          trigger.focus({ preventScroll: true });
        }
      }
      setVisualPanelOpen(false, { restoreFocus: false });
    }
    if (nextOpen && musicPanelOpen) {
      if (els.musicPanel && els.musicPanel.contains(document.activeElement)) {
        if (trigger === els.panelToggle) {
          els.panelToggle.focus({ preventScroll: true });
        } else {
          trigger.focus({ preventScroll: true });
        }
      }
      setMusicPanelOpen(false, { restoreFocus: false });
    }
    if (
      nextOpen === false &&
      restoreFocus &&
      panelOpen &&
      els.panel.contains(document.activeElement)
    ) {
      if (trigger === els.panelToggle) {
        els.panelToggle.focus({ preventScroll: true });
      } else {
        trigger.focus({ preventScroll: true });
      }
    }
    panelOpen = nextOpen;
    els.panel.hidden = !panelOpen;
    root.classList.toggle('is-panel-open', panelOpen);
    for (const item of els.panelTriggers) {
      item.setAttribute(
        'aria-expanded',
        String(panelOpen && item.dataset.panelTrigger === panelMode),
      );
    }
  }

  function togglePanelMode(mode) {
    const nextMode = mode === 'speed' || mode === 'view' ? mode : 'scenes';
    if (panelOpen && panelMode === nextMode) {
      setPanelOpen(false);
      return;
    }
    if (panelOpen && els.panel && els.panel.contains(document.activeElement)) {
      const trigger = panelTriggerForMode(nextMode);
      if (trigger) trigger.focus({ preventScroll: true });
    }
    setPanelMode(nextMode);
    setPanelOpen(true);
  }

  function setVisualPanelOpen(open, { restoreFocus = true } = {}) {
    const nextOpen = Boolean(open);
    if (nextOpen && panelOpen) {
      if (els.panel && els.panel.contains(document.activeElement)) {
        els.visualToggle.focus({ preventScroll: true });
      }
      setPanelOpen(false, { restoreFocus: false });
    }
    if (nextOpen && musicPanelOpen) {
      if (els.musicPanel && els.musicPanel.contains(document.activeElement)) {
        els.visualToggle.focus({ preventScroll: true });
      }
      setMusicPanelOpen(false, { restoreFocus: false });
    }
    if (
      nextOpen === false &&
      restoreFocus &&
      visualPanelOpen &&
      els.visualPanel &&
      els.visualPanel.contains(document.activeElement)
    ) {
      els.visualToggle.focus({ preventScroll: true });
    }
    visualPanelOpen = nextOpen;
    if (els.visualPanel) {
      els.visualPanel.hidden = !visualPanelOpen;
      if (visualPanelOpen) {
        els.visualPanel.removeAttribute('inert');
        els.visualPanel.removeAttribute('aria-hidden');
      } else {
        els.visualPanel.setAttribute('inert', '');
        els.visualPanel.setAttribute('aria-hidden', 'true');
      }
    }
    if (els.visualShell) {
      els.visualShell.classList.toggle('is-open', visualPanelOpen);
    }
    root.classList.toggle('is-visual-open', visualPanelOpen);
    if (els.visualToggle) {
      els.visualToggle.setAttribute('aria-expanded', String(visualPanelOpen));
      const label = visualPanelOpen
        ? 'Hide visual settings'
        : 'Show visual settings';
      els.visualToggle.setAttribute('aria-label', label);
      els.visualToggle.title = label;
    }
  }

  function setMusicPanelOpen(open, { restoreFocus = true } = {}) {
    const nextOpen = Boolean(open);
    if (nextOpen && panelOpen) {
      if (els.panel && els.panel.contains(document.activeElement)) {
        els.musicPanelToggle.focus({ preventScroll: true });
      }
      setPanelOpen(false, { restoreFocus: false });
    }
    if (nextOpen && visualPanelOpen) {
      if (els.visualPanel && els.visualPanel.contains(document.activeElement)) {
        els.musicPanelToggle.focus({ preventScroll: true });
      }
      setVisualPanelOpen(false, { restoreFocus: false });
    }
    if (
      nextOpen === false &&
      restoreFocus &&
      musicPanelOpen &&
      els.musicPanel &&
      els.musicPanel.contains(document.activeElement)
    ) {
      els.musicPanelToggle.focus({ preventScroll: true });
    }
    musicPanelOpen = nextOpen;
    if (els.musicPanel) {
      els.musicPanel.hidden = !musicPanelOpen;
      if (musicPanelOpen) {
        els.musicPanel.removeAttribute('inert');
        els.musicPanel.removeAttribute('aria-hidden');
      } else {
        els.musicPanel.setAttribute('inert', '');
        els.musicPanel.setAttribute('aria-hidden', 'true');
      }
    }
    if (els.musicShell) {
      els.musicShell.classList.toggle('is-open', musicPanelOpen);
    }
    root.classList.toggle('is-music-open', musicPanelOpen);
    if (els.musicPanelToggle) {
      els.musicPanelToggle.setAttribute('aria-expanded', String(musicPanelOpen));
      const label = musicPanelOpen
        ? 'Hide music and audio reactive settings'
        : 'Show music and audio reactive settings';
      els.musicPanelToggle.setAttribute('aria-label', label);
      els.musicPanelToggle.title = label;
    }
    if (musicPanelOpen && lastMusicSnapshot && lastMusicSnapshot.segmentEditable) {
      window.requestAnimationFrame(() => {
        if (lastMusicSnapshot) drawWaveform(lastMusicSnapshot);
      });
    }
  }

  function setConcealed(next) {
    if (next === concealed) return;
    concealed = next;
    root.classList.toggle('is-concealed', concealed);
    root.dataset.concealed = String(concealed);

    if (concealed) {
      setPanelOpen(false);
      setVisualPanelOpen(false);
      setMusicPanelOpen(false);
      els.main.setAttribute('inert', '');
      els.main.setAttribute('aria-hidden', 'true');
      if (els.visualShell) {
        els.visualShell.setAttribute('inert', '');
        els.visualShell.setAttribute('aria-hidden', 'true');
      }
      if (els.musicShell) {
        els.musicShell.setAttribute('inert', '');
        els.musicShell.setAttribute('aria-hidden', 'true');
      }
      els.restore.focus({ preventScroll: true });
    } else {
      els.main.removeAttribute('inert');
      els.main.removeAttribute('aria-hidden');
      if (els.visualShell) {
        els.visualShell.removeAttribute('inert');
        els.visualShell.removeAttribute('aria-hidden');
      }
      if (els.musicShell) {
        els.musicShell.removeAttribute('inert');
        els.musicShell.removeAttribute('aria-hidden');
      }
      els.panelToggle.focus({ preventScroll: true });
    }
    sync(true);
  }

  function beginScrub() {
    if (scrubbing || reduceMotion) return;
    scrubbing = true;
    resumeAfterScrub = !clock.snapshot().paused;
    if (resumeAfterScrub) clock.pause();
    sync(true);
  }

  function endScrub() {
    if (!scrubbing) return;
    scrubbing = false;
    if (resumeAfterScrub) clock.resume();
    resumeAfterScrub = false;
    sync(true);
  }

  function applyReducedMotion(reduced) {
    reduceMotion = reduced;
    root.classList.toggle('is-reduced-motion', reduceMotion);
    root.dataset.reducedMotion = String(reduceMotion);
    for (const control of transportControls) control.disabled = reduceMotion;
    els.reducedNote.hidden = !reduceMotion;

    if (reduceMotion && scrubbing) {
      const shouldResume = resumeAfterScrub;
      scrubbing = false;
      resumeAfterScrub = false;
      if (shouldResume) clock.resume();
    }
    updateReactive(true);
    sync(true);
  }

  /* ------------------------------------------------------------------ *
   *  Stage 7 — audio-reactive controls
   * ------------------------------------------------------------------ */

  function emitReactiveChange() {
    if (typeof onAudioReactiveChange !== 'function') return;
    try {
      onAudioReactiveChange(reactiveSettings);
    } catch {
      /* A failing listener must never break the interface controls. */
    }
  }

  function updateReactive(force = false) {
    if (!els.reactive) return;
    const pct = Math.round(reactiveSettings.intensity * 100);
    const unavailable = reactiveUnavailableState;
    const disabled = reduceMotion || unavailable;
    const key = [
      reactiveSettings.enabled,
      reactiveSettings.preset,
      pct,
      reduceMotion,
      unavailable,
    ].join('|');
    if (!force && key === lastReactiveUiKey) return;
    lastReactiveUiKey = key;

    els.reactive.classList.toggle('is-disabled', disabled);
    els.reactive.classList.toggle('is-unavailable', unavailable);
    els.reactive.classList.toggle('is-off', !reactiveSettings.enabled);
    els.reactive.dataset.enabled = String(reactiveSettings.enabled);
    els.reactive.dataset.preset = reactiveSettings.preset;

    if (els.reactiveToggle) {
      els.reactiveToggle.disabled = disabled;
      els.reactiveToggle.setAttribute(
        'aria-pressed',
        String(reactiveSettings.enabled),
      );
      els.reactiveToggle.setAttribute(
        'aria-label',
        reactiveSettings.enabled
          ? 'Turn audio-reactive visuals off'
          : 'Turn audio-reactive visuals on',
      );
      if (els.reactiveToggleLabel) {
        els.reactiveToggleLabel.textContent = reactiveSettings.enabled
          ? 'On'
          : 'Off';
      }
    }

    for (const button of els.reactivePresets) {
      button.disabled = disabled;
      button.setAttribute(
        'aria-pressed',
        String(button.dataset.reactivePreset === reactiveSettings.preset),
      );
    }

    if (els.reactiveIntensity) {
      els.reactiveIntensity.disabled = disabled;
      const value = String(pct);
      if (els.reactiveIntensity.value !== value) {
        els.reactiveIntensity.value = value;
      }
      els.reactiveIntensity.setAttribute('aria-valuetext', `${pct}% intensity`);
      els.reactiveIntensity.style.setProperty('--volume', `${pct}%`);
    }
    if (els.reactiveIntensityLabel) {
      els.reactiveIntensityLabel.textContent = `${pct}%`;
    }
    if (els.reactiveNote) els.reactiveNote.hidden = !reduceMotion;
    if (els.reactiveUnavailable) els.reactiveUnavailable.hidden = !unavailable;
  }

  function setReactiveSettings(patch = {}, { persist = true, notify = true } = {}) {
    reactiveSettings = normalizeReactiveSettings({
      ...reactiveSettings,
      ...patch,
    });
    if (persist) saveReactiveSettings(undefined, reactiveSettings);
    updateReactive(true);
    if (notify) emitReactiveChange();
    return reactiveSettings;
  }

  /* ------------------------------------------------------------------ *
   *  M11-C — visual customization controls
   * ------------------------------------------------------------------ */

  function syncSavedVisualState() {
    if (typeof clock.getSavedVisualSettings !== 'function') return;
    const saved = clock.getSavedVisualSettings();
    savedVisualSettings = saved ? normalizeVisualSettings(saved) : null;
  }

  function activeVisualPreset() {
    return Object.hasOwn(VISUAL_PRESETS, visualSettings.preset)
      ? VISUAL_PRESETS[visualSettings.preset]
      : null;
  }

  function updateVisual(force = false) {
    if (!els.visual) return;
    const preset = activeVisualPreset();
    const savedReady = Boolean(savedVisualSettings);
    const key = [
      visualSettings.preset,
      ...VISUAL_SETTING_GROUPS.flatMap((groupKey) =>
        Object.keys(VISUAL_SETTINGS_SCHEMA[groupKey].fields).map(
          (fieldKey) => visualSettings[groupKey][fieldKey],
        ),
      ),
      savedReady,
      visualStatus.text,
      visualStatus.error,
    ].join('|');
    if (!force && key === lastVisualUiKey) return;
    lastVisualUiKey = key;

    const isCustom = visualSettings.preset === VISUAL_CUSTOM_PRESET;
    els.visual.dataset.preset = visualSettings.preset;
    els.visual.classList.toggle('is-custom', isCustom);

    if (els.visualActive) {
      els.visualActive.textContent = preset ? preset.label : 'Custom';
    }
    if (els.visualDescription) {
      els.visualDescription.textContent = preset
        ? preset.description
        : 'Custom configuration — refine any control below to shape your own look.';
    }

    for (const button of els.visualPresets) {
      button.setAttribute(
        'aria-pressed',
        String(button.dataset.visualPreset === visualSettings.preset),
      );
    }

    for (const [groupKey, group] of Object.entries(VISUAL_SETTINGS_SCHEMA)) {
      for (const [fieldKey, field] of Object.entries(group.fields)) {
        const path = `${groupKey}.${fieldKey}`;
        const value = visualSettings[groupKey][fieldKey];
        const display = formatVisualValue(fieldKey, value);
        const input = visualFieldInputs.get(path);
        if (input) {
          const valueText = String(value);
          if (input.value !== valueText) input.value = valueText;
          if (input.dataset.visualDisplay !== display) {
            input.dataset.visualDisplay = display;
            input.style.setProperty(
              '--volume',
              `${visualRangePercent(field, value).toFixed(2)}%`,
            );
            input.setAttribute('aria-valuetext', `${field.label}: ${display}`);
          }
        }
        const output = visualValueOutputs.get(path);
        if (output && output.textContent !== display) {
          output.textContent = display;
        }
      }
    }

    if (els.visualRestore) {
      els.visualRestore.disabled = !savedReady;
      els.visualRestore.title = savedReady
        ? 'Restore your saved custom configuration'
        : 'No saved custom configuration yet';
    }
    if (els.visualStatus) {
      els.visualStatus.hidden = !visualStatus.text;
      els.visualStatus.textContent = visualStatus.text;
      els.visualStatus.classList.toggle('is-error', Boolean(visualStatus.error));
    }
  }

  function adoptVisualFromClock(force = false) {
    if (typeof clock.getVisualSettings !== 'function') {
      if (force) updateVisual(true);
      return;
    }
    const revision =
      typeof clock.getVisualRevision === 'function'
        ? clock.getVisualRevision()
        : null;
    if (!force && revision !== null && revision === lastVisualRevision) return;
    visualSettings = normalizeVisualSettings(clock.getVisualSettings());
    lastVisualRevision = revision;
    updateVisual(true);
  }

  function pollVisualSettings() {
    if (pendingVisualPreview) return;
    if (typeof clock.getVisualRevision !== 'function') return;
    const revision = clock.getVisualRevision();
    if (revision === lastVisualRevision) return;
    adoptVisualFromClock();
  }

  /* M12-A: colour-filter previews re-bake cached scene layers. Coalesce
     rapid slider input to a bounded cadence while keeping lightweight
     parameter changes immediate; release/preset actions always apply the
     exact committed settings synchronously. */
  const VISUAL_FILTER_PREVIEW_INTERVAL_MS = 60;
  let pendingVisualPreview = null;
  let visualPreviewTimer = 0;
  let lastVisualFilterPreviewAt = 0;

  function visualFilterKey(settings) {
    const params = deriveVisualRenderParams(settings);
    return `${params.environment.filter}|${params.flower.filter}`;
  }

  function cancelPendingVisualPreview() {
    if (visualPreviewTimer) {
      clearTimeout(visualPreviewTimer);
      visualPreviewTimer = 0;
    }
    pendingVisualPreview = null;
  }

  function applyVisualPreview(normalized, filterKey) {
    let applied = normalized;
    if (typeof clock.previewVisualSettings === 'function') {
      const result = clock.previewVisualSettings(normalized);
      if (result) applied = normalizeVisualSettings(result);
    }
    visualSettings = applied;
    lastVisualFilterPreviewAt = performance.now();
    if (filterKey !== null) lastAppliedVisualFilterKey = filterKey;
    lastVisualRevision =
      typeof clock.getVisualRevision === 'function'
        ? clock.getVisualRevision()
        : lastVisualRevision;
    updateVisual(true);
    return visualSettings;
  }

  function flushPendingVisualPreview() {
    visualPreviewTimer = 0;
    const pending = pendingVisualPreview;
    pendingVisualPreview = null;
    if (!pending) return;
    applyVisualPreview(pending, visualFilterKey(pending));
  }

  function commitVisualSettings(next, status = null, persist = true) {
    const normalized = normalizeVisualSettings(next);
    if (persist) {
      cancelPendingVisualPreview();
      let applied = normalized;
      if (typeof clock.setVisualSettings === 'function') {
        const result = clock.setVisualSettings(normalized);
        if (result) applied = normalizeVisualSettings(result);
      }
      visualSettings = applied;
      lastAppliedVisualFilterKey = visualFilterKey(applied);
      lastVisualRevision =
        typeof clock.getVisualRevision === 'function'
          ? clock.getVisualRevision()
          : lastVisualRevision;
    } else if (typeof clock.previewVisualSettings === 'function') {
      const filterKey = visualFilterKey(normalized);
      visualSettings = normalized;
      if (filterKey === lastAppliedVisualFilterKey) {
        cancelPendingVisualPreview();
        applyVisualPreview(normalized, filterKey);
      } else {
        const now = performance.now();
        if (
          !pendingVisualPreview &&
          now - lastVisualFilterPreviewAt >= VISUAL_FILTER_PREVIEW_INTERVAL_MS
        ) {
          applyVisualPreview(normalized, filterKey);
        } else {
          pendingVisualPreview = normalized;
          if (!visualPreviewTimer) {
            const wait = Math.max(
              0,
              VISUAL_FILTER_PREVIEW_INTERVAL_MS - (now - lastVisualFilterPreviewAt),
            );
            visualPreviewTimer = setTimeout(flushPendingVisualPreview, wait);
          }
        }
      }
    } else if (typeof clock.setVisualSettings === 'function') {
      // When persist is false, skip storage; in-memory updates happen below.
      // Do NOT call clock.setVisualSettings to avoid saving to localStorage.
      visualSettings = normalized;
    }
    if (status) visualStatus = status;
    updateVisual(true);
    return visualSettings;
  }

  function handleVisualFieldInput(input, persist = true) {
    const path = input.dataset.visualField;
    if (!path) return;
    const [groupKey, fieldKey] = path.split('.');
    const group = VISUAL_SETTINGS_SCHEMA[groupKey];
    const field = group && group.fields[fieldKey];
    if (!field) return;
    const raw = Number(input.value);
    if (!Number.isFinite(raw)) return;
    visualStatus = { text: '', error: false };
    commitVisualSettings(
      {
        ...visualSettings,
        preset: VISUAL_CUSTOM_PRESET,
        [groupKey]: {
          ...visualSettings[groupKey],
          [fieldKey]: raw,
        },
      },
      null,
      persist,
    );
  }

  function handleVisualPreset(presetId) {
    if (!Object.hasOwn(VISUAL_PRESETS, presetId)) return;
    const preset = VISUAL_PRESETS[presetId];
    commitVisualSettings(applyVisualPreset(presetId), {
      text: `${preset.label} preset applied.`,
      error: false,
    });
  }

  function handleVisualSave() {
    let saved =
      typeof clock.saveCustomVisualSettings === 'function'
        ? clock.saveCustomVisualSettings()
        : null;
    if (saved === true) {
      saved = normalizeVisualSettings({
        ...visualSettings,
        preset: VISUAL_CUSTOM_PRESET,
      });
    }
    if (saved) {
      savedVisualSettings = normalizeVisualSettings(saved);
      visualStatus = { text: 'Custom configuration saved.', error: false };
    } else {
      savedVisualSettings = null;
      visualStatus = {
        text: 'Could not save custom configuration.',
        error: true,
      };
    }
    updateVisual(true);
  }

  function handleVisualRestore() {
    const statusText = 'Saved custom configuration restored.';
    if (typeof clock.restoreSavedVisualSettings !== 'function') {
      if (savedVisualSettings) {
        commitVisualSettings(savedVisualSettings, { text: statusText, error: false });
        return;
      }
      visualStatus = {
        text: 'No saved custom configuration to restore.',
        error: true,
      };
      updateVisual(true);
      return;
    }
    const restored = clock.restoreSavedVisualSettings();
    if (!restored) {
      syncSavedVisualState();
      visualStatus = {
        text: 'No saved custom configuration to restore.',
        error: true,
      };
      updateVisual(true);
      return;
    }
    visualSettings = normalizeVisualSettings(restored);
    lastVisualRevision =
      typeof clock.getVisualRevision === 'function'
        ? clock.getVisualRevision()
        : lastVisualRevision;
    syncSavedVisualState();
    visualStatus = { text: statusText, error: false };
    updateVisual(true);
  }

  function handleVisualReset() {
    const reset =
      typeof clock.resetVisualSettings === 'function'
        ? clock.resetVisualSettings()
        : normalizeVisualSettings();
    visualSettings = normalizeVisualSettings(reset);
    lastVisualRevision =
      typeof clock.getVisualRevision === 'function'
        ? clock.getVisualRevision()
        : lastVisualRevision;
    visualStatus = { text: 'Original defaults restored.', error: false };
    updateVisual(true);
  }

  function updateMusic(ms, force = false) {
    if (!els.music) return;
    lastMusicSnapshot = ms;
    const hasTrack = Boolean(ms && ms.name);
    ensureDraft(ms);
    const arrangement =
      ms && ms.arrangement && ARRANGEMENT_COPY[ms.arrangement]
        ? ms.arrangement
        : 'auto';
    const arrangementCopy = ARRANGEMENT_COPY[arrangement];
    const previewing = Boolean(ms && ms.previewing);
    const statusKey = !ms
      ? 'empty'
      : ms.loading && !hasTrack
        ? 'loading'
        : !hasTrack
          ? 'empty'
          : previewing
            ? 'preview'
            : ms.playing
              ? 'playing'
              : ms.wanted
                ? 'paused'
                : 'ready';
    const statusText =
      statusKey === 'loading'
        ? 'Checking…'
        : statusKey === 'empty'
          ? 'No music'
          : statusKey === 'preview'
            ? 'Preview'
            : statusKey === 'playing'
              ? 'Playing'
              : statusKey === 'paused'
                ? 'Paused'
                : 'Ready';
    const pct = ms ? Math.round(ms.volume * 100) : 70;
    const wanted = Boolean(ms && ms.wanted);
    const muted = Boolean(ms && ms.muted);
    const loading = Boolean(ms && ms.loading);
    const toggleDisabled = !hasTrack || reduceMotion;
    const message = ms
      ? loading
        ? `Checking ${ms.loadingName || 'MP3'}…`
        : ms.error || ''
      : '';
    const isError = Boolean(ms && !loading && ms.error);
    const isBuiltin = Boolean(hasTrack && ms.sourceKind === 'builtin');
    const isCustom = Boolean(hasTrack && ms.sourceKind === 'custom');
    const trackId = hasTrack ? ms.trackId || '' : '';
    const hasStashed = Boolean(ms && ms.hasStashedCustom);
    const stashedName = ms && ms.stashedCustomName ? ms.stashedCustomName : '';
    const detail = hasTrack
      ? isBuiltin
        ? arrangement === 'auto'
          ? 'Built-in soundtrack · 0:48 · synced to the 48 s story'
          : `Built-in soundtrack · 0:48 · ${arrangementCopy.label}`
        : describeTrackDuration(ms.duration, arrangement)
      : '';
    const name = hasTrack ? ms.name : '';
    const sourceLabel = hasTrack ? (isBuiltin ? 'Built-in' : 'My MP3') : '';
    const customHint = isBuiltin
      ? hasStashed
        ? `Your MP3 "${stashedName}" is ready to resume, or choose a different file.`
        : 'Switch to your own MP3. Files stay local; choose an arrangement for how it follows the story.'
      : 'Add your own MP3, then trim a loop segment and choose how it follows the story.';
    const warning = hasTrack && ms.planWarning ? String(ms.planWarning) : '';
    const appliedSegment = segmentKeyOf(ms && ms.segment);
    const key = [
      hasTrack,
      statusKey,
      pct,
      muted,
      wanted,
      toggleDisabled,
      loading,
      message,
      isError,
      name,
      detail,
      isBuiltin,
      isCustom,
      trackId,
      sourceLabel,
      hasStashed,
      stashedName,
      customHint,
      arrangement,
      warning,
      appliedSegment,
      Boolean(ms && ms.segmentEditable),
      Boolean(ms && ms.segmentIgnored),
      previewing,
      previewing ? ms.previewStart : 0,
      previewing ? ms.previewEnd : 0,
      Boolean(ms && ms.planFeasible),
      ms && ms.effectiveMapping ? ms.effectiveMapping : '',
    ].join('|');

    if (!force && key === lastMusicKey) {
      if (ms && ms.segmentEditable) updateSegmentLive(ms);
      return;
    }
    lastMusicKey = key;

    root.dataset.musicState = statusKey;
    els.music.dataset.musicState = statusKey;
    els.music.classList.toggle('has-error', isError);

    els.musicTrack.hidden = !hasTrack;
    els.musicCustom.hidden = isCustom;
    els.musicStatus.textContent = statusText;
    els.musicStatus.dataset.state = statusKey;

    if (els.musicArrangement) {
      if (els.musicArrangement.value !== arrangement) {
        els.musicArrangement.value = arrangement;
      }
      els.musicArrangement.disabled = loading || !hasTrack;
    }
    if (els.musicArrangementDesc) {
      els.musicArrangementDesc.textContent = arrangementCopy.description;
    }
    if (els.musicArrangementWarning) {
      els.musicArrangementWarning.hidden = !warning;
      els.musicArrangementWarning.textContent = warning;
      els.musicArrangementWarning.classList.toggle('is-warning', Boolean(warning));
    }

    for (const card of els.musicBuiltin) {
      const active = isBuiltin && trackId === card.dataset.trackId;
      card.disabled = loading;
      card.setAttribute('aria-pressed', String(active));
      card.classList.toggle('is-active', active);
      card.dataset.playing = String(active && wanted);
    }

    els.musicName.textContent = name;
    els.musicName.title = name;
    els.musicDetail.textContent = detail;
    els.musicSource.hidden = !hasTrack;
    els.musicSource.textContent = sourceLabel;
    els.musicSource.dataset.kind = isBuiltin ? 'builtin' : 'custom';

    els.musicReplace.hidden = !isCustom;
    els.musicReplace.disabled = loading;
    els.musicCustomHint.textContent = customHint;
    els.musicRestore.hidden = !hasStashed;
    els.musicRestore.disabled = loading;
    els.musicRestore.title = hasStashed ? `Use ${stashedName}` : 'Use my MP3';
    els.musicRestore.setAttribute(
      'aria-label',
      hasStashed ? `Use my MP3, ${stashedName}` : 'Use my MP3',
    );
    els.musicRemove.setAttribute(
      'aria-label',
      isBuiltin ? 'Remove built-in soundtrack' : 'Remove music track',
    );

    for (const button of els.musicChoose) button.disabled = loading;

    els.musicToggle.disabled = toggleDisabled;
    els.musicToggle.dataset.wanted = String(wanted);
    els.musicToggle.setAttribute('aria-label', wanted ? 'Pause music' : 'Play music');
    els.musicToggle.title = reduceMotion && hasTrack
      ? 'Music is paused while reduced motion is on'
      : wanted
        ? 'Pause music'
        : 'Play music';
    els.musicToggleLabel.textContent = wanted ? 'Pause' : 'Play';

    els.musicMute.setAttribute('aria-pressed', String(muted));
    els.musicMute.setAttribute('aria-label', muted ? 'Unmute music' : 'Mute music');
    els.musicMute.title = muted ? 'Unmute music' : 'Mute music';

    const pctText = String(pct);
    if (els.musicVolume.value !== pctText) els.musicVolume.value = pctText;
    els.musicVolume.style.setProperty('--volume', `${pct}%`);
    els.musicVolume.setAttribute('aria-valuetext', `${pct}%`);
    els.musicVolumeLabel.textContent = `${pct}%`;

    els.musicMessage.hidden = !message;
    els.musicMessage.textContent = message;
    els.musicMessage.classList.toggle('is-error', isError);

    renderDraftControls(ms);
  }

  function sync(force = false) {
    const state = clock.snapshot();
    const activeScene = sceneIndexAt(state.storyTime);
    const effectivePaused = state.paused || reduceMotion;
    const progress = Math.min(1, Math.max(0, state.storyTime / TIMELINE_DURATION));
    const musicState = music ? music.sync(state, { reduceMotion }) : null;
    updateMusic(musicState, force);
    updateLyricsPanel(musicState, force);
    updateCaptions(musicState);
    const analysis =
      music && typeof music.getAnalysis === 'function'
        ? music.getAnalysis()
        : null;
    const unavailable = Boolean(analysis && analysis.available === false);
    if (unavailable !== reactiveUnavailableState) {
      reactiveUnavailableState = unavailable;
      lastReactiveUiKey = '';
    }
    updateReactive(force);

    if (force || activeScene !== lastActiveScene) {
      lastActiveScene = activeScene;
      for (let i = 0; i < els.scenes.length; i += 1) {
        els.scenes[i].setAttribute('aria-current', String(i === activeScene));
      }
      els.sceneLabel.textContent = reduceMotion
        ? 'Reduced motion'
        : SCENES[activeScene].name;
    }

    if (force || effectivePaused !== lastPaused) {
      lastPaused = effectivePaused;
      root.dataset.paused = String(effectivePaused);
      const label = effectivePaused ? 'Play' : 'Pause';
      els.play.setAttribute('aria-label', label);
      els.play.title = label;
    }

    if (force || state.speed !== lastSpeed) {
      lastSpeed = state.speed;
      for (const button of els.speeds) {
        button.setAttribute('aria-pressed', String(Number(button.dataset.speed) === state.speed));
      }
      if (els.speedLabel) els.speedLabel.textContent = `${state.speed}×`;
      if (els.speedToggle) {
        const speedLabel = `Playback speed, ${state.speed}×`;
        els.speedToggle.setAttribute('aria-label', speedLabel);
        els.speedToggle.title = speedLabel;
      }
    }

    if (!scrubbing) {
      const value = state.storyTime.toFixed(2);
      if (els.timeline.value !== value) els.timeline.value = value;
    }

    const progressText = `${(progress * 100).toFixed(2)}%`;
    if (progressText !== lastProgress) {
      lastProgress = progressText;
      els.timeline.style.setProperty('--progress', progressText);
    }

    const currentLabel = formatTime(state.storyTime);
    if (currentLabel !== lastTime) {
      lastTime = currentLabel;
      els.currentTime.textContent = currentLabel;
      els.timeline.setAttribute(
        'aria-valuetext',
        `${currentLabel} of ${totalLabel}`,
      );
    }
  }

  function goToScene(index) {
    if (reduceMotion) return;
    const next = ((index % SCENES.length) + SCENES.length) % SCENES.length;
    clock.seek(SCENES[next].start);
    sync(true);
  }

  function handleKeydown(event) {
    if (event.key === 'Escape' || event.key === 'Esc') {
      if (concealed) {
        event.preventDefault();
        setConcealed(false);
      } else if (visualPanelOpen) {
        event.preventDefault();
        setVisualPanelOpen(false);
        els.visualToggle.focus({ preventScroll: true });
      } else if (musicPanelOpen) {
        event.preventDefault();
        setMusicPanelOpen(false);
        els.musicPanelToggle.focus({ preventScroll: true });
      } else if (panelOpen) {
        event.preventDefault();
        const trigger = panelTriggerForMode(panelMode);
        setPanelOpen(false);
        if (trigger) trigger.focus({ preventScroll: true });
      }
      return;
    }
    if (
      (event.key === 'c' || event.key === 'C') &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.repeat &&
      !isTextEntryTarget(event.target)
    ) {
      if (captionsAvailable) {
        event.preventDefault();
        toggleCaptions();
      }
    }
  }

  function updateFullscreenButton() {
    const active = fullscreenActive();
    els.fullscreen.setAttribute('aria-pressed', String(active));
    els.fullscreen.setAttribute('aria-label', active ? 'Exit fullscreen' : 'Enter fullscreen');
    els.fullscreenLabel.textContent = active ? 'Exit fullscreen' : 'Fullscreen';
  }

  async function toggleFullscreen() {
    if (fullscreenActive()) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) {
        try {
          await exit.call(document);
        } catch {
          /* The browser already left fullscreen. */
        }
      }
      return;
    }

    const request = host.requestFullscreen || host.webkitRequestFullscreen;
    if (!request) {
      setConcealed(true);
      return;
    }

    try {
      await request.call(host);
    } catch {
      /* Fullscreen can be blocked; fall back to the hidden-interface view. */
      setConcealed(true);
    }
  }

  els.play.addEventListener('click', () => {
    if (reduceMotion) return;
    if (clock.snapshot().paused) clock.resume();
    else clock.pause();
    sync(true);
  });

  els.restart.addEventListener('click', () => {
    if (reduceMotion) return;
    clock.seek(0);
    if (clock.snapshot().paused) clock.resume();
    sync(true);
  });

  els.prev.addEventListener('click', () => {
    if (reduceMotion) return;
    goToScene(sceneIndexAt(clock.snapshot().storyTime) - 1);
  });

  els.next.addEventListener('click', () => {
    if (reduceMotion) return;
    goToScene(sceneIndexAt(clock.snapshot().storyTime) + 1);
  });

  els.panelToggle.addEventListener('click', () => {
    togglePanelMode('scenes');
  });

  if (els.speedToggle) {
    els.speedToggle.addEventListener('click', () => {
      togglePanelMode('speed');
    });
  }

  if (els.viewToggle) {
    els.viewToggle.addEventListener('click', () => {
      togglePanelMode('view');
    });
  }

  if (els.visualToggle) {
    els.visualToggle.addEventListener('click', () => {
      setVisualPanelOpen(!visualPanelOpen);
    });
  }

  if (els.musicPanelToggle) {
    els.musicPanelToggle.addEventListener('click', () => {
      setMusicPanelOpen(!musicPanelOpen);
    });
  }

  for (const button of els.scenes) {
    button.addEventListener('click', () => {
      if (reduceMotion) return;
      clock.seek(Number(button.dataset.start));
      sync(true);
    });
  }

  for (const button of els.speeds) {
    button.addEventListener('click', () => {
      if (reduceMotion) return;
      clock.setSpeed(Number(button.dataset.speed));
      sync(true);
    });
  }

  if (els.music && music) {
    for (const button of els.musicChoose) {
      button.addEventListener('click', () => {
        if (music.snapshot().loading) return;
        els.musicInput.value = '';
        els.musicInput.click();
      });
    }

    for (const card of els.musicBuiltin) {
      card.addEventListener('click', async () => {
        if (typeof music.loadBuiltin !== 'function') return;
        if (music.snapshot().loading) return;
        const pending = music.loadBuiltin(card.dataset.trackId);
        sync(true);
        try {
          await pending;
        } finally {
          sync(true);
        }
      });
    }

    if (els.musicRestore) {
      els.musicRestore.addEventListener('click', async () => {
        if (typeof music.restoreCustom !== 'function') return;
        if (music.snapshot().loading) return;
        const hadTrack = Boolean(music.snapshot().name);
        const pending = music.restoreCustom();
        sync(true);
        let result = null;
        try {
          result = await pending;
        } finally {
          sync(true);
        }
        if (result && result.ok) {
          /* The restore control is now hidden; keep keyboard focus on Play. */
          els.musicToggle.focus({ preventScroll: true });
        } else if (!hadTrack && els.musicChooseCustom) {
          els.musicChooseCustom.focus({ preventScroll: true });
        }
      });
    }

    els.musicInput.addEventListener('change', async () => {
      const file = els.musicInput.files && els.musicInput.files[0];
      els.musicInput.value = '';
      if (!file) return;
      const wasCustom = music.snapshot().sourceKind === 'custom';
      const pending = music.loadFile(file);
      sync(true);
      let result = null;
      try {
        result = await pending;
      } finally {
        sync(true);
      }
      if (!wasCustom && result && result.ok) {
        /* The custom chooser is now hidden; keep keyboard focus on Play. */
        els.musicToggle.focus({ preventScroll: true });
      }
    });

    els.musicToggle.addEventListener('click', () => {
      if (reduceMotion) return;
      const state = music.snapshot();
      music.setPlaying(!state.wanted);
      sync(true);
    });

    els.musicRemove.addEventListener('click', () => {
      const removed = music.snapshot();
      if (removed && removed.sourceKind === 'custom') {
        customLyricDoc = null;
        lastCaptionKey = '';
        lastCaptionActiveKey = '';
      }
      music.removeTrack();
      sync(true);
      if (els.musicChooseCustom) {
        els.musicChooseCustom.focus({ preventScroll: true });
      }
    });

    els.musicMute.addEventListener('click', () => {
      music.toggleMute();
      sync(true);
    });

    els.musicVolume.addEventListener('input', () => {
      music.setVolume(Number(els.musicVolume.value) / 100);
      sync(true);
    });

    if (els.musicArrangement) {
      els.musicArrangement.addEventListener('change', () => {
        if (typeof music.setArrangement !== 'function') return;
        segmentNotice = { text: '', error: false };
        music.setArrangement(els.musicArrangement.value);
        sync(true);
      });
    }

    function updateDraftFromRange(which, rawValue) {
      const ms = lastMusicSnapshot || music.snapshot();
      if (!ms || !ms.segmentEditable) return;
      const duration = Math.max(0, Number(ms.duration) || 0);
      const minLength = minSegmentFor(ms);
      const requested = Number(rawValue);
      if (!Number.isFinite(requested) || duration <= 0) return;

      if (which === 'start') {
        const maxStart = Math.max(0, Math.min(duration, segmentDraft.end - minLength));
        const nextStart = clampNumber(requested, 0, maxStart);
        segmentDraft.start = nextStart;
        if (segmentDraft.end - nextStart < minLength - 1e-6) {
          segmentDraft.end = Math.min(duration, nextStart + minLength);
        }
      } else {
        const minEnd = Math.min(duration, segmentDraft.start + minLength);
        const nextEnd = clampNumber(requested, minEnd, duration);
        segmentDraft.end = nextEnd;
        if (nextEnd - segmentDraft.start < minLength - 1e-6) {
          segmentDraft.start = Math.max(0, nextEnd - minLength);
        }
      }

      if (music.snapshot().previewing) music.stopPreview();
      segmentNotice = { text: '', error: false };
      sync(true);
    }

    if (els.musicSegmentStart) {
      els.musicSegmentStart.addEventListener('input', () => {
        updateDraftFromRange('start', els.musicSegmentStart.value);
      });
    }
    if (els.musicSegmentEnd) {
      els.musicSegmentEnd.addEventListener('input', () => {
        updateDraftFromRange('end', els.musicSegmentEnd.value);
      });
    }

    if (els.musicSegmentPreview) {
      els.musicSegmentPreview.addEventListener('click', () => {
        if (typeof music.previewSegment !== 'function') return;
        const snapshot = music.snapshot();
        if (snapshot.previewing) {
          segmentNotice = { text: 'Preview stopped.', error: false };
          music.stopPreview();
          sync(true);
          return;
        }
        const checked = validateSegment(
          segmentDraft.start,
          segmentDraft.end,
          snapshot.duration,
        );
        if (!checked.ok) {
          segmentNotice = { text: checked.message, error: true };
          sync(true);
          return;
        }
        segmentNotice = { text: '', error: false };
        const result = music.previewSegment(segmentDraft.start, segmentDraft.end);
        if (result && result.ok === false) {
          segmentNotice = {
            text: result.message || 'Could not preview this segment.',
            error: true,
          };
        }
        sync(true);
      });
    }

    if (els.musicSegmentApply) {
      els.musicSegmentApply.addEventListener('click', () => {
        if (typeof music.setSegment !== 'function') return;
        const snapshot = music.snapshot();
        const checked = validateSegment(
          segmentDraft.start,
          segmentDraft.end,
          snapshot.duration,
        );
        if (!checked.ok) {
          segmentNotice = { text: checked.message, error: true };
          sync(true);
          return;
        }
        const result = music.setSegment(checked.segment.start, checked.segment.end);
        if (result && result.ok) {
          segmentDraft = {
            start: result.segment.start,
            end: result.segment.end,
          };
          segmentNotice = {
            text:
              snapshot.segmentIgnored
                ? 'Segment saved for Cinematic modes.'
                : 'Segment applied.',
            error: false,
          };
        } else {
          segmentNotice = {
            text: (result && result.message) || 'Could not apply this segment.',
            error: true,
          };
        }
        sync(true);
      });
    }

    if (els.musicSegmentReset) {
      els.musicSegmentReset.addEventListener('click', () => {
        if (typeof music.resetSegment !== 'function') return;
        const result = music.resetSegment();
        if (result && result.ok) {
          const duration = Number(music.snapshot().duration) || 0;
          segmentDraft = { start: 0, end: duration };
          segmentNotice = { text: 'Reset to full track.', error: false };
        } else {
          segmentNotice = {
            text: (result && result.message) || 'Could not reset the segment.',
            error: true,
          };
        }
        sync(true);
      });
    }
  } else if (els.music) {
    els.music.hidden = true;
  }

  /* ---- Stage 6 listeners: captions, lyric import and timestamp editing ---- */

  if (els.reactiveToggle) {
    els.reactiveToggle.addEventListener('click', () => {
      if (reduceMotion) return;
      setReactiveSettings({ enabled: !reactiveSettings.enabled });
    });
  }
  for (const button of els.reactivePresets) {
    button.addEventListener('click', () => {
      if (reduceMotion) return;
      setReactiveSettings({
        preset: normalizeReactivePreset(button.dataset.reactivePreset),
      });
    });
  }
  if (els.reactiveIntensity) {
    const onIntensity = () => {
      if (reduceMotion) return;
      setReactiveSettings({
        intensity: normalizeReactiveIntensity(
          Number(els.reactiveIntensity.value) / 100,
        ),
      });
    };
    els.reactiveIntensity.addEventListener('input', onIntensity);
    els.reactiveIntensity.addEventListener('change', onIntensity);
  }

  if (els.visual) {
    /* One delegated input listener covers all sixteen schema sliders. */
    els.visual.addEventListener('input', (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const input = target.closest('[data-visual-field]');
      if (!input || !els.visual.contains(input)) return;
      handleVisualFieldInput(input, false);
    });
    /* Slider input applies live without touching storage; release persists. */
    els.visual.addEventListener('change', (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const input = target.closest('[data-visual-field]');
      if (!input || !els.visual.contains(input)) return;
      handleVisualFieldInput(input, true);
    });
    for (const button of els.visualPresets) {
      button.addEventListener('click', () => {
        handleVisualPreset(button.dataset.visualPreset);
      });
      button.addEventListener('keydown', event => {
        if (event.key === 'Enter') {
          event.preventDefault();
          handleVisualPreset(button.dataset.visualPreset);
          // Ensure visual revision is updated so pollVisualSettings picks up the change
          if (typeof clock.getVisualRevision === 'function') {
            lastVisualRevision = clock.getVisualRevision();
          }
        }
      });
    }
    if (els.visualSave) {
      els.visualSave.addEventListener('click', handleVisualSave);
    }
    if (els.visualRestore) {
      els.visualRestore.addEventListener('click', handleVisualRestore);
    }
    if (els.visualReset) {
      els.visualReset.addEventListener('click', handleVisualReset);
    }
  }

  if (els.captionsToggle) {
    els.captionsToggle.addEventListener('click', toggleCaptions);
  }

  if (els.musicLyricsImport && els.musicLyricsInput) {
    els.musicLyricsImport.addEventListener('click', () => {
      if (els.musicLyricsImport.disabled) return;
      els.musicLyricsInput.value = '';
      els.musicLyricsInput.click();
    });

    els.musicLyricsInput.addEventListener('change', async () => {
      const file = els.musicLyricsInput.files && els.musicLyricsInput.files[0];
      els.musicLyricsInput.value = '';
      if (!file) return;
      await importLyricsFile(file);
    });
  }

  if (els.musicLyricsPoetic) {
    els.musicLyricsPoetic.addEventListener('click', () => {
      const snapshot = lastMusicSnapshot || (music ? music.snapshot() : null);
      if (!snapshot || snapshot.sourceKind !== 'builtin' || !snapshot.trackId) return;
      builtinLyricOverrides.delete(snapshot.trackId);
      lyricsNotice = { text: 'Restored built-in poetic text.', error: false };
      lastCaptionKey = '';
      lastCaptionActiveKey = '';
      clearCaptionAnnouncement();
      sync(true);
    });
  }

  if (els.musicLyricsClear) {
    els.musicLyricsClear.addEventListener('click', () => {
      const snapshot = lastMusicSnapshot || (music ? music.snapshot() : null);
      if (!snapshot || snapshot.sourceKind !== 'custom') return;
      if (customLyricDoc && customLyricDoc.url !== snapshot.url) return;
      customLyricDoc = null;
      lyricsNotice = { text: 'Lyrics removed.', error: false };
      lastCaptionKey = '';
      lastCaptionActiveKey = '';
      clearCaptionAnnouncement();
      sync(true);
      if (els.musicLyricsImport) {
        els.musicLyricsImport.focus({ preventScroll: true });
      }
    });
  }

  if (els.musicLyricsLines) {
    els.musicLyricsLines.addEventListener('click', (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const button = target.closest('[data-lyric-action]');
      if (!button || !els.musicLyricsLines.contains(button) || button.disabled) {
        return;
      }
      const index = Number(button.dataset.lineIndex);
      if (!Number.isInteger(index)) return;
      const action = button.dataset.lyricAction;
      if (action === 'stamp') {
        stampLyricLine(index);
      } else if (action === 'nudge-back') {
        nudgeLyricLine(index, -0.1);
      } else if (action === 'nudge-forward') {
        nudgeLyricLine(index, 0.1);
      }
    });

    els.musicLyricsLines.addEventListener('change', (event) => {
      const target = event.target;
      if (!(target instanceof Element) || !target.matches('[data-lyric-time]')) {
        return;
      }
      commitLyricInput(target);
    });

    els.musicLyricsLines.addEventListener('keydown', (event) => {
      const target = event.target;
      if (!(target instanceof Element) || !target.matches('[data-lyric-time]')) {
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        commitLyricInput(target);
        return;
      }
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        const step = (event.shiftKey ? 1 : 0.1) * (event.key === 'ArrowUp' ? 1 : -1);
        nudgeLyricLineFromInput(target, step);
      }
    });
  }

  els.timeline.addEventListener('pointerdown', (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    beginScrub();
  });

  els.timeline.addEventListener('input', () => {
    if (reduceMotion) return;
    clock.seek(Number(els.timeline.value));
    sync();
  });

  window.addEventListener('pointerup', endScrub, { passive: true });
  window.addEventListener('pointercancel', endScrub, { passive: true });
  window.addEventListener('blur', endScrub);

  els.fullscreen.addEventListener('click', toggleFullscreen);
  els.hide.addEventListener('click', () => setConcealed(true));
  els.restore.addEventListener('click', () => setConcealed(false));
  document.addEventListener('keydown', handleKeydown);
  document.addEventListener('fullscreenchange', updateFullscreenButton);
  document.addEventListener('webkitfullscreenchange', updateFullscreenButton);

  if (typeof motionPreference.addEventListener === 'function') {
    motionPreference.addEventListener('change', (event) => {
      applyReducedMotion(event.matches);
    });
  } else {
    motionPreference.addListener((event) => applyReducedMotion(event.matches));
  }

  if (els.musicWaveWrap && typeof ResizeObserver !== 'undefined') {
    const waveformObserver = new ResizeObserver(() => {
      if (lastMusicSnapshot && lastMusicSnapshot.segmentEditable) {
        drawWaveform(lastMusicSnapshot);
      }
    });
    waveformObserver.observe(els.musicWaveWrap);
  }
  window.addEventListener(
    'resize',
    () => {
      if (lastMusicSnapshot && lastMusicSnapshot.segmentEditable) {
        drawWaveform(lastMusicSnapshot);
      }
    },
    { passive: true },
  );

  root.dataset.ready = 'true';
  updateMusic(music ? music.snapshot() : null, true);
  applyReducedMotion(reduceMotion);
  updateReactive(true);
  syncSavedVisualState();
  adoptVisualFromClock(true);
  updateFullscreenButton();
  setPanelMode(panelMode);
  setPanelOpen(false);
  setVisualPanelOpen(false);
  setMusicPanelOpen(false);

  const tick = () => {
    pollVisualSettings();
    sync();
    window.requestAnimationFrame(tick);
  };
  sync(true);
  window.requestAnimationFrame(tick);

  return {
    closePanel: () => setPanelOpen(false),
    closeVisualPanel: () => setVisualPanelOpen(false),
    closeMusicPanel: () => setMusicPanelOpen(false),
    hide: () => setConcealed(true),
    restore: () => setConcealed(false),
    getAudioReactiveSettings: () => reactiveSettings,
    setAudioReactiveSettings: (patch) => setReactiveSettings(patch),
    getVisualSettings: () => normalizeVisualSettings(visualSettings),
  };
}
