import { LOOP } from '../scene/loop-timeline.js?v=13';
import { SOUNDTRACKS } from './soundtracks.js?v=14';
import {
  analysisQualityConfig,
  createAnalysisState,
  ensureBandRanges,
  resetAnalysis,
  setAnalysisQuality as setAnalysisStateQuality,
  settleAnalysis,
  updateAnalysis,
} from './audio-analysis.js?v=1';
import {
  ARRANGEMENTS,
  SAFE_RATE_RANGE,
  expectedPosition,
  fullSegment,
  resolveArrangement,
  segmentDrift,
  validateSegment,
} from './playback-plan.js?v=18';

/*
 * M10 Stage 3 + Stage 4 + Stage 5 — local soundtrack engine.
 *
 * Auto mode preserves Stage 3 exactly: the 48-second story clock stays the
 * master clock and every track is positioned at `storyTime % D`.
 *
 * Stage 4 adds bundled original built-in soundtracks with prebuffered,
 * faded track switching and a temporary seekable Blob URL fallback for hosts
 * without HTTP Range support.
 *
 * Stage 5 adds trimmed MP3 segments and three explicit arrangements:
 * Cinematic Fit (rate + position mapped across 48 s inside a safe rate window,
 * falling back to original tempo with a warning when unsafe), Cinematic
 * Natural (original tempo, segmented looping at the visual boundary) and
 * Continuous (whole track independent of story seeks/loops). Segment seams
 * fade out just before wrapping and fade back in, and previews use a separate
 * short-lived element so no stale source can overlap the active track.
 */
export const MUSIC_DEFAULT_VOLUME = 0.7;
export const MUSIC_DRIFT_TOLERANCE = 0.25;
export const MUSIC_METADATA_TIMEOUT = 20000;
export const MUSIC_FADE_OUT_MS = 70;
export const MUSIC_FADE_IN_MS = 170;
export const MUSIC_PREVIEW_FADE_OUT_MS = 120;
export const MUSIC_PREVIEW_FADE_IN_MS = 120;
const MUSIC_READY_TIMEOUT = 2500;
const SEGMENT_WRAP_LOOKAHEAD_MS = 25;

const SUPPORTED_TYPES = new Set([
  '',
  'application/octet-stream',
  'audio/mpeg',
  'audio/mp3',
  'audio/x-mpeg',
  'audio/x-mp3',
]);

const MESSAGES = Object.freeze({
  noFile: 'No file was selected. Choose an MP3 file to add music.',
  notMp3: 'That file is not an MP3. Choose an .mp3 file to add music.',
  emptyFile: 'That MP3 file is empty. Choose a different file.',
  unreadable:
    'Could not read this MP3. The file may be damaged or use an unsupported codec.',
  timeout: 'Loading this MP3 took too long. Try a different file.',
  blocked: 'The browser blocked music playback. Press play to start music.',
  unsupported: 'This MP3 cannot be played in this browser. Try a different file.',
  playFailed: 'Could not start music playback. Press play to try again.',
  mediaError: 'This MP3 could not be played. Try replacing the file.',
  builtinUnavailable:
    'Could not load this built-in soundtrack. Press play to try again or choose an MP3.',
  builtinMediaError:
    'This built-in soundtrack could not be played. Choose another track or an MP3.',
  unknownBuiltin: 'That built-in soundtrack is not available.',
  noStashedCustom: 'No saved MP3 is available for this session.',
  previewFailed: 'Could not preview this segment. Press play to try again.',
  segmentNeedsTrack: 'Load an MP3 before choosing a loop segment.',
  segmentCustomOnly: 'Loop segments are available for uploaded MP3s.',
  unknownArrangement: 'That music arrangement is not available.',
});

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** Maps the master story clock to a position in a track of any duration. */
export function mapStoryToAudio(storyTime, duration) {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  const time = Number.isFinite(storyTime)
    ? clamp(storyTime, 0, LOOP.duration)
    : 0;
  const mapped = time % duration;
  if (!Number.isFinite(mapped) || mapped < 0) return 0;
  return mapped >= duration ? 0 : mapped;
}

/** Shortest signed distance between an audio position and the expected one. */
export function circularDrift(audioTime, expected, duration) {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  if (!Number.isFinite(audioTime)) return expected;
  let diff = audioTime - expected;
  if (diff > duration / 2) diff -= duration;
  if (diff < -duration / 2) diff += duration;
  return diff;
}

/** Returns an empty string for a plausible MP3, otherwise a helpful message. */
export function validateMp3File(file) {
  if (!file) return MESSAGES.noFile;
  const name = typeof file.name === 'string' ? file.name : '';
  const type = typeof file.type === 'string' ? file.type.toLowerCase() : '';
  if (!/\.mp3$/i.test(name) || !SUPPORTED_TYPES.has(type)) {
    return MESSAGES.notMp3;
  }
  if (!Number.isFinite(file.size) || file.size <= 0) return MESSAGES.emptyFile;
  return '';
}

function loadAudioMetadata(audio, url, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;

    const cleanup = () => {
      audio.removeEventListener('loadedmetadata', onLoaded);
      audio.removeEventListener('error', onError);
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };

    const finish = (result) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    function onLoaded() {
      const duration = Number(audio.duration);
      if (Number.isFinite(duration) && duration > 0) {
        finish({ ok: true, duration });
      } else {
        finish({ ok: false, reason: 'unreadable', message: MESSAGES.unreadable });
      }
    }

    function onError() {
      finish({ ok: false, reason: 'unreadable', message: MESSAGES.unreadable });
    }

    audio.addEventListener('loadedmetadata', onLoaded);
    audio.addEventListener('error', onError);

    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timer = setTimeout(() => {
        finish({ ok: false, reason: 'timeout', message: MESSAGES.timeout });
      }, timeoutMs);
    }

    try {
      audio.src = url;
    } catch {
      finish({ ok: false, reason: 'unreadable', message: MESSAGES.unreadable });
      return;
    }

    if (audio.readyState >= 1) onLoaded();
  });
}

export function createMusicEngine(options = {}) {
  const createAudio =
    options.createAudio ||
    (() => {
      const audio = new Audio();
      audio.preload = 'metadata';
      return audio;
    });
  const createObjectURL =
    options.createObjectURL ||
    ((file) => URL.createObjectURL(file));
  const revokeObjectURL =
    options.revokeObjectURL ||
    ((url) => URL.revokeObjectURL(url));
  const documentRef =
    options.documentRef !== undefined
      ? options.documentRef
      : typeof document !== 'undefined'
        ? document
        : null;
  const windowRef =
    options.windowRef !== undefined
      ? options.windowRef
      : typeof window !== 'undefined'
        ? window
        : null;
  const getHidden =
    options.getHidden || (() => Boolean(documentRef && documentRef.hidden));
  const metadataTimeoutMs =
    options.metadataTimeoutMs !== undefined
      ? options.metadataTimeoutMs
      : MUSIC_METADATA_TIMEOUT;
  const driftTolerance =
    options.driftTolerance !== undefined
      ? options.driftTolerance
      : MUSIC_DRIFT_TOLERANCE;
  const fadeOutMs = Number.isFinite(options.fadeOutMs)
    ? Math.max(0, options.fadeOutMs)
    : MUSIC_FADE_OUT_MS;
  const fadeInMs = Number.isFinite(options.fadeInMs)
    ? Math.max(0, options.fadeInMs)
    : MUSIC_FADE_IN_MS;
  const readyTimeoutMs =
    options.readyTimeoutMs !== undefined
      ? Math.max(0, Number(options.readyTimeoutMs) || 0)
      : metadataTimeoutMs > 0
        ? Math.min(metadataTimeoutMs, MUSIC_READY_TIMEOUT)
        : 0;
  const fetchImpl =
    options.fetchImpl ||
    (typeof fetch === 'function'
      ? (url, init) => fetch(url, init)
      : null);
  const builtinTracks = Array.isArray(options.builtinTracks)
    ? options.builtinTracks.filter(
        (track) =>
          track &&
          typeof track.id === 'string' &&
          typeof track.src === 'string' &&
          track.src.length > 0,
      )
    : SOUNDTRACKS;
  const previewFadeInMs = Number.isFinite(options.previewFadeInMs)
    ? Math.max(0, options.previewFadeInMs)
    : MUSIC_PREVIEW_FADE_IN_MS;
  const previewFadeOutMs = Number.isFinite(options.previewFadeOutMs)
    ? Math.max(0, options.previewFadeOutMs)
    : MUSIC_PREVIEW_FADE_OUT_MS;
  const previewPollMs = Number.isFinite(options.previewPollMs)
    ? Math.max(5, options.previewPollMs)
    : 30;
  const AudioContextCtor =
    options.AudioContext ||
    (windowRef && (windowRef.AudioContext || windowRef.webkitAudioContext)) ||
    null;
  const nowMs =
    typeof options.now === 'function'
      ? options.now
      : () => {
          try {
            if (
              windowRef &&
              windowRef.performance &&
              typeof windowRef.performance.now === 'function'
            ) {
              return windowRef.performance.now();
            }
          } catch {
            /* Fall back to wall time if performance is unavailable. */
          }
          return Date.now();
        };

  let activeTrack = null; // { audio, url, releaseUrl, name, title, duration, sourceKind, trackId, description, segment, revokeUrl, gain }
  let stashedCustom = null; // { url, name, duration, segment, file } kept in session memory
  let arrangement = 'auto';
  let preview = null; // { audio, url, name, start, end, duration, gain, timer, metadataListener, ... }
  let previewToken = 0;
  let resyncFade = false;
  let loading = false;
  let loadingName = '';
  let loadToken = 0;
  let activeFetchAbort = null;
  let volume = Number.isFinite(options.initialVolume)
    ? clamp(options.initialVolume, 0, 1)
    : MUSIC_DEFAULT_VOLUME;
  let muted = false;
  let wanted = false;
  let errorMessage = '';
  let errorKind = '';
  let disposed = false;

  /* Stage 7: one shared AudioContext/AnalyserNode; sources attach per
     media element and disconnect on detach/stop so no stale element feeds
     the visualiser. Failure of any Web Audio step degrades silently. */
  let audioContext = null;
  let analyserNode = null;
  let analyserFrequency = null;
  let analyserTime = null;
  let analysisUnavailable = !options.audioContext && typeof AudioContextCtor !== 'function';
  let analysisQuality = 'high';
  let analysisLastTick = -Infinity;
  let analysisLastTime = 0;
  const analysisState = createAnalysisState();
  analysisState.available = !analysisUnavailable;
  const analysisSources = new Map();
  const analysisBlocked = new Set();

  let hasClockState = false;
  let lastState = { storyTime: 0, cycleIndex: 0, paused: true, speed: 1 };
  let reduceMotion = false;
  let lastSync = null;
  let lastShouldPlay = false;
  let desiredPlaying = false;
  let needsResync = true;
  let playPending = false;
  let driftCorrections = 0;

  function normalizeState(state) {
    if (!state || typeof state !== 'object') return lastState;
    return {
      storyTime: Number.isFinite(state.storyTime)
        ? clamp(state.storyTime, 0, LOOP.duration)
        : 0,
      cycleIndex:
        Number.isFinite(state.cycleIndex) && state.cycleIndex > 0
          ? Math.floor(state.cycleIndex)
          : 0,
      paused: Boolean(state.paused),
      speed: Number.isFinite(state.speed) && state.speed > 0 ? state.speed : 1,
    };
  }

  function applyTrackVolume(track) {
    if (!track || !track.audio) return;
    const gain = Number.isFinite(track.gain) ? clamp(track.gain, 0, 1) : 1;
    try {
      track.audio.volume = clamp(volume * gain, 0, 1);
      track.audio.muted = muted;
    } catch {
      /* Volume is best-effort on non-standard media elements. */
    }
  }

  function planFor(track, overrideSegment = null, storySpeed = null) {
    const duration = track ? track.duration : 0;
    const segment = overrideSegment || (track ? track.segment : null);
    const speed = Number.isFinite(storySpeed)
      ? storySpeed
      : hasClockState
        ? lastState.speed
        : 1;
    return resolveArrangement({
      arrangement,
      segment,
      duration,
      storySpeed: speed,
    });
  }

  function isSegmentArrangement(plan) {
    return Boolean(
      plan && (plan.arrangement === 'fit' || plan.arrangement === 'natural'),
    );
  }

  function applyAudioSettings(track, plan = null) {
    if (!track || !track.audio) return;
    const activePlan =
      plan || (track === activeTrack ? planFor(track) : null);
    track.audio.loop = activePlan
      ? activePlan.arrangement === 'auto' ||
        activePlan.arrangement === 'continuous'
      : true;
    applyTrackVolume(track);
  }

  function expectedFor(plan, track, storyTime) {
    if (!plan || plan.arrangement === 'continuous' || !track) return null;
    /* Auto must stay byte-for-byte compatible with Stage 3, including the
       inclusive seam sample where mapStoryToAudio(48, D > 48) stays at 48. */
    if (plan.arrangement === 'auto') {
      return mapStoryToAudio(storyTime, track.duration);
    }
    return expectedPosition(plan, storyTime);
  }

  function rateFor(plan, storySpeed) {
    if (!plan || plan.arrangement === 'continuous') return 1;
    const speed = Number.isFinite(storySpeed) && storySpeed > 0 ? storySpeed : 1;
    if (plan.arrangement === 'auto') return clamp(speed, SAFE_RATE_RANGE.min, SAFE_RATE_RANGE.max);
    const raw = Number.isFinite(plan.rate) ? plan.rate : speed;
    return clamp(raw, SAFE_RATE_RANGE.min, SAFE_RATE_RANGE.max);
  }

  /* ------------------------------------------------------------------ *
   *  Stage 7 — audio analysis adapter
   * ------------------------------------------------------------------ */

  function applyAnalyserConfig() {
    if (!analyserNode || !audioContext) return;
    const config = analysisQualityConfig(analysisQuality);
    try {
      if (analyserNode.fftSize !== config.fftSize) {
        analyserNode.fftSize = config.fftSize;
      }
      analyserNode.smoothingTimeConstant = config.smoothing;
      analyserNode.minDecibels = -90;
      analyserNode.maxDecibels = -10;
    } catch {
      /* Minimal or partially implemented analysers: keep going quietly. */
    }
    const fft =
      Number.isFinite(analyserNode.fftSize) && analyserNode.fftSize >= 32
        ? analyserNode.fftSize
        : config.fftSize;
    const bins =
      Number.isFinite(analyserNode.frequencyBinCount) &&
      analyserNode.frequencyBinCount > 0
        ? analyserNode.frequencyBinCount
        : Math.max(1, Math.floor(fft / 2));
    analyserFrequency = new Uint8Array(bins);
    analyserTime = new Uint8Array(fft);
    const sampleRate =
      Number.isFinite(audioContext.sampleRate) && audioContext.sampleRate > 0
        ? audioContext.sampleRate
        : 48000;
    ensureBandRanges(analysisState, sampleRate, fft);
  }

  function ensureAnalysisContext() {
    if (audioContext) return audioContext;
    if (analysisUnavailable || disposed) return null;
    const owned = !options.audioContext;
    try {
      if (options.audioContext) {
        audioContext = options.audioContext;
      } else if (typeof AudioContextCtor === 'function') {
        audioContext = new AudioContextCtor();
      }
      if (!audioContext) throw new Error('AudioContext unavailable');
      analyserNode = audioContext.createAnalyser();
      if (!analyserNode) throw new Error('AnalyserNode unavailable');
      applyAnalyserConfig();
      analyserNode.connect(audioContext.destination);
      analysisState.available = true;
      analysisState.ready = true;
    } catch {
      if (owned && audioContext && typeof audioContext.close === 'function') {
        try {
          const closing = audioContext.close();
          if (closing && typeof closing.catch === 'function') closing.catch(() => {});
        } catch {
          /* The partially built context may already be unusable. */
        }
      }
      analysisUnavailable = true;
      audioContext = null;
      analyserNode = null;
      analyserFrequency = null;
      analyserTime = null;
      analysisState.available = false;
      analysisState.ready = false;
    }
    return audioContext;
  }

  function resumeAnalysisContext() {
    if (!audioContext) return Promise.resolve(false);
    try {
      if (audioContext.state === 'running') return Promise.resolve(true);
      if (typeof audioContext.resume === 'function') {
        const result = audioContext.resume();
        if (result && typeof result.then === 'function') {
          return result
            .then(() => Boolean(audioContext && audioContext.state === 'running'))
            .catch(() => false);
        }
        return Promise.resolve(audioContext.state === 'running');
      }
    } catch {
      /* Autoplay policy or a closed context: fall back to silence. */
    }
    return Promise.resolve(false);
  }

  function audioStillOwned(audio) {
    return Boolean(
      (activeTrack && activeTrack.audio === audio) ||
        (preview && preview.audio === audio),
    );
  }

  /**
   * Creates the MediaElementAudioSourceNode only while the shared context is
   * actually running, so a suspended context can never mute normal playback.
   */
  function attachAnalyserSource(audio) {
    if (!audio || disposed || analysisBlocked.has(audio)) return null;
    const existing = analysisSources.get(audio);
    if (existing) return existing;
    const context = ensureAnalysisContext();
    if (!context || !analyserNode) return null;
    if (context.state !== 'running') return null;
    try {
      const source = context.createMediaElementSource(audio);
      source.connect(analyserNode);
      const entry = { source };
      analysisSources.set(audio, entry);
      analysisState.ready = true;
      analysisState.available = true;
      return entry;
    } catch {
      analysisBlocked.add(audio);
      return null;
    }
  }

  function requestAnalyser(audio) {
    if (!audio || disposed || analysisBlocked.has(audio)) return;
    if (analysisSources.has(audio)) return;
    const context = ensureAnalysisContext();
    if (!context || !analyserNode) return;
    if (context.state === 'running') {
      attachAnalyserSource(audio);
      return;
    }
    resumeAnalysisContext().then((running) => {
      if (!running || disposed || !analyserNode || !audioStillOwned(audio)) return;
      attachAnalyserSource(audio);
    });
  }

  function releaseAnalyserSource(audio) {
    if (!audio) return;
    const entry = analysisSources.get(audio);
    if (!entry) return;
    analysisSources.delete(audio);
    try {
      entry.source.disconnect();
    } catch {
      /* Disconnect is best-effort during teardown. */
    }
  }

  function setAnalysisQuality(tier) {
    const normalized = setAnalysisStateQuality(analysisState, tier);
    analysisQuality = normalized;
    if (analyserNode) applyAnalyserConfig();
    return normalized;
  }

  /** Returns the live, allocation-free analysis state (treat as read-only). */
  function getAnalysis() {
    return analysisState;
  }

  /**
   * Samples at the quality tier's cadence (20/15/10 Hz). Follows whichever
   * source is audible (preview supersedes active while previewing), settles
   * smoothly to zero when paused/muted/hidden, and resets immediately when
   * the tab is hidden so returning never shows stale pulses.
   */
  function tickAnalysis(force = false) {
    if (disposed) return analysisState;
    if (getHidden()) {
      if (!analysisState.settled || analysisState.playbackActive) {
        resetAnalysis(analysisState);
        analysisState.playbackActive = false;
      }
      analysisLastTick = -Infinity;
      analysisLastTime = 0;
      return analysisState;
    }

    const now = nowMs();
    const config = analysisQualityConfig(analysisQuality);
    if (!force && now - analysisLastTick < config.intervalMs) {
      return analysisState;
    }
    analysisLastTick = now;
    const dt =
      analysisLastTime > 0
        ? clamp((now - analysisLastTime) / 1000, 0.005, 0.25)
        : config.intervalMs / 1000;
    analysisLastTime = now;

    const track = activeTrack;
    const trackPlaying = Boolean(
      track && track.audio && !track.audio.paused && wanted,
    );
    const trackGain =
      track && Number.isFinite(track.gain) ? clamp(track.gain, 0, 1) : 1;
    const trackAudible = Boolean(
      trackPlaying &&
        !track.audio.muted &&
        trackGain > 0.02 &&
        analysisSources.has(track.audio),
    );
    const previewPlaying = Boolean(preview && preview.playing && preview.audio);
    const previewGain =
      preview && Number.isFinite(preview.gain) ? clamp(preview.gain, 0, 1) : 1;
    const previewAudible = Boolean(
      previewPlaying &&
        !preview.audio.muted &&
        previewGain > 0.02 &&
        analysisSources.has(preview.audio),
    );
    const globallyAudible = !muted && volume > 0.001;

    if (globallyAudible && audioContext && audioContext.state === 'suspended') {
      resumeAnalysisContext();
    }

    const contextRunning = Boolean(
      audioContext && audioContext.state === 'running',
    );
    const hasSignal = Boolean(
      globallyAudible &&
        contextRunning &&
        analyserNode &&
        analyserFrequency &&
        (trackAudible || previewAudible),
    );

    if (hasSignal) {
      let readOk = false;
      try {
        analyserNode.getByteFrequencyData(analyserFrequency);
        if (
          config.useTimeDomain &&
          analyserTime &&
          typeof analyserNode.getByteTimeDomainData === 'function'
        ) {
          analyserNode.getByteTimeDomainData(analyserTime);
        }
        readOk = true;
      } catch {
        readOk = false;
      }
      if (readOk) {
        updateAnalysis(
          analysisState,
          analyserFrequency,
          config.useTimeDomain ? analyserTime : null,
          dt,
          { active: true },
        );
        return analysisState;
      }
    }

    if (!analysisState.settled || analysisState.playbackActive) {
      settleAnalysis(analysisState, dt);
    } else {
      analysisState.playbackActive = false;
    }
    return analysisState;
  }

  function disposeAnalysis() {
    for (const entry of analysisSources.values()) {
      try {
        entry.source.disconnect();
      } catch {
        /* Ignore disconnect errors during teardown. */
      }
    }
    analysisSources.clear();
    resetAnalysis(analysisState);
    analysisState.playbackActive = false;
    analysisState.ready = false;
    if (audioContext && typeof audioContext.close === 'function') {
      try {
        const closing = audioContext.close();
        if (closing && typeof closing.catch === 'function') closing.catch(() => {});
      } catch {
        /* A context may already be closed or unavailable. */
      }
    }
    audioContext = null;
    analyserNode = null;
    analyserFrequency = null;
    analyserTime = null;
  }

  function stopPreviewInternal(resumeActive = true) {
    const current = preview;
    if (!current) return;
    preview = null;
    previewToken += 1;
    releaseAnalyserSource(current.audio);
    if (current.timer !== null && current.timer !== undefined) {
      clearInterval(current.timer);
    }
    if (current.metaTimer !== null && current.metaTimer !== undefined) {
      clearTimeout(current.metaTimer);
    }
    if (current.audio) {
      try {
        if (current.metadataListener) {
          current.audio.removeEventListener('loadedmetadata', current.metadataListener);
        }
        if (current.errorListener) {
          current.audio.removeEventListener('error', current.errorListener);
        }
      } catch {
        /* Minimal media elements may not support listener removal. */
      }
    }
    cancelTrackFade(current);
    try {
      current.audio.pause();
      current.audio.removeAttribute('src');
      current.audio.load();
    } catch {
      /* Ignore cleanup errors for a preview element. */
    }
    if (resumeActive && activeTrack) {
      const track = activeTrack;
      cancelTrackFade(track);
      try {
        track.audio.pause();
      } catch {
        /* Ignore pause errors while ending a preview. */
      }
      track.gain = 0;
      track.wrapArmed = false;
      applyTrackVolume(track);
      if (wanted) {
        resyncFade = true;
      } else {
        track.gain = 1;
        applyTrackVolume(track);
      }
      lastSync = null;
      lastShouldPlay = false;
      needsResync = true;
      if (hasClockState && !disposed) sync();
    }
  }

  function previewTick() {
    const current = preview;
    if (!current || disposed) return;
    tickAnalysis();
    const audio = current.audio;
    const now = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    const remaining = current.end - now;
    if (remaining <= 0.001) {
      stopPreviewInternal(true);
      return;
    }
    if (previewFadeOutMs > 0 && !current.fadingOut) {
      const remainingMs = (remaining / 1) * 1000;
      if (remainingMs <= previewFadeOutMs + 15) {
        current.fadingOut = true;
        const duration = Math.max(0, Math.min(previewFadeOutMs, remainingMs - 5));
        if (duration < 1) {
          /* Too close to the selected end for a timed ramp: snap to silence
             so the preview never cuts off at full volume. */
          cancelTrackFade(current);
          current.gain = 0;
          applyTrackVolume(current);
        } else {
          fadeTrack(current, 0, duration);
        }
      }
    }
  }

  function startPreviewPlayback(current, token) {
    if (preview !== current || token !== previewToken || disposed) return;
    setAudioTime(current.audio, current.start, current.duration);
    let result;
    try {
      result = current.audio.play();
    } catch (error) {
      setErrorMessage('preview', MESSAGES.previewFailed);
      stopPreviewInternal(true);
      return;
    }
    const afterPlay = () => {
      if (preview !== current || token !== previewToken || disposed) return;
      requestAnalyser(current.audio);
      current.playing = true;
      current.fadingOut = false;
      fadeTrack(current, 1, previewFadeInMs);
      current.timer = setInterval(previewTick, previewPollMs);
    };
    if (result && typeof result.then === 'function') {
      result.then(afterPlay).catch(() => {
        if (preview !== current) return;
        setErrorMessage('preview', MESSAGES.previewFailed);
        stopPreviewInternal(true);
      });
    } else {
      afterPlay();
    }
  }

  /** Stops any gain ramp on a track and resolves the pending ramp as aborted. */
  function cancelTrackFade(track) {
    if (!track) return;
    if (track.fadeTimer !== null && track.fadeTimer !== undefined) {
      clearTimeout(track.fadeTimer);
      track.fadeTimer = null;
    }
    if (typeof track.cancelFade === 'function') {
      const cancel = track.cancelFade;
      track.cancelFade = null;
      cancel();
    }
  }

  /**
   * Ramps a track's effective gain toward `target`. Resolves true when the
   * ramp completes and false if it is cancelled (for example by a newer
   * switch or teardown). Kept short so handoffs stay responsive.
   */
  function fadeTrack(track, target, durationMs) {
    if (!track) return Promise.resolve(false);
    cancelTrackFade(track);
    return new Promise((resolve) => {
      let settled = false;
      const finish = (completed) => {
        if (settled) return;
        settled = true;
        if (track.fadeTimer !== null && track.fadeTimer !== undefined) {
          clearTimeout(track.fadeTimer);
          track.fadeTimer = null;
        }
        track.cancelFade = null;
        resolve(completed);
      };
      track.cancelFade = () => finish(false);

      const from = Number.isFinite(track.gain) ? clamp(track.gain, 0, 1) : 1;
      const to = clamp(target, 0, 1);
      if (!(durationMs > 0) || Math.abs(from - to) < 1e-6) {
        track.gain = to;
        applyTrackVolume(track);
        finish(true);
        return;
      }

      const started = Date.now();
      const tick = () => {
        if (settled) return;
        const progress = clamp((Date.now() - started) / durationMs, 0, 1);
        track.gain = from + (to - from) * progress;
        applyTrackVolume(track);
        if (progress >= 1) {
          track.gain = to;
          applyTrackVolume(track);
          finish(true);
        } else {
          track.fadeTimer = setTimeout(tick, 16);
        }
      };
      tick();
    });
  }

  /** Aborts any in-flight built-in fallback download. */
  function abortActiveFetch() {
    if (!activeFetchAbort) return;
    const controller = activeFetchAbort;
    activeFetchAbort = null;
    try {
      controller.abort();
    } catch {
      /* Ignore abort errors from non-standard abort controllers. */
    }
  }

  /**
   * Some simple static servers (including Python's http.server) omit Range
   * support, which makes an <audio> element non-seekable even after the whole
   * file downloads. Blob URLs are always seekable, so built-ins fall back to
   * one when the loaded media exposes no full seek range.
   */
  function hasFullSeekRange(audio, duration) {
    let ranges;
    try {
      ranges = audio.seekable;
    } catch {
      return true;
    }
    if (!ranges || typeof ranges.length !== 'number') return true;
    if (ranges.length === 0) return false;
    try {
      const last = ranges.length - 1;
      const start = Number(ranges.start(last));
      const end = Number(ranges.end(last));
      if (!Number.isFinite(start) || !Number.isFinite(end)) return false;
      return start <= 0.05 && end >= Math.max(0.5, duration - 0.5);
    } catch {
      return true;
    }
  }

  async function fetchBuiltinBlobUrl(url, timeoutMs) {
    if (!fetchImpl) return { ok: false, reason: 'fetch' };
    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null;
    abortActiveFetch();
    activeFetchAbort = controller;
    let timer = null;
    if (controller && Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timer = setTimeout(() => {
        try {
          controller.abort();
        } catch {
          /* Ignore abort errors. */
        }
      }, timeoutMs);
    }
    try {
      const response = await fetchImpl(
        url,
        controller ? { signal: controller.signal } : undefined,
      );
      if (!response || response.ok === false) {
        return { ok: false, reason: 'fetch' };
      }
      const blob = await response.blob();
      if (!blob || blob.size === 0) return { ok: false, reason: 'fetch' };
      const objectUrl = createObjectURL(blob);
      if (!objectUrl || typeof objectUrl !== 'string') {
        return { ok: false, reason: 'fetch' };
      }
      return { ok: true, url: objectUrl };
    } catch (error) {
      if (error && error.name === 'AbortError') {
        return { ok: false, cancelled: true };
      }
      return { ok: false, reason: 'fetch' };
    } finally {
      if (timer !== null) clearTimeout(timer);
      if (activeFetchAbort === controller) activeFetchAbort = null;
    }
  }

  /** Waits briefly for the incoming track to prebuffer at its start position. */
  function prepareAudio(audio, duration, token, source = {}) {
    if (readyTimeoutMs <= 0 || disposed || token !== loadToken || !audio) {
      return Promise.resolve({ ok: true });
    }
    const segment =
      source.segment && source.segment.length > 0
        ? source.segment
        : fullSegment(duration);
    const plan = resolveArrangement({
      arrangement,
      segment,
      duration,
      storySpeed: hasClockState ? lastState.speed : 1,
    });
    let expected = 0;
    if (hasClockState) {
      if (plan.arrangement === 'auto') {
        expected = mapStoryToAudio(lastState.storyTime, duration);
      } else if (plan.arrangement === 'continuous') {
        expected = 0;
      } else {
        expected = expectedPosition(plan, lastState.storyTime) || 0;
      }
    }
    setAudioTime(audio, expected, duration);

    const ready = () => audio.readyState >= 3 && audio.seeking !== true;
    if (ready()) return Promise.resolve({ ok: true });

    return new Promise((resolve) => {
      let settled = false;
      let timeoutId = null;
      let pollId = null;
      const cleanup = () => {
        audio.removeEventListener('canplay', onProgress);
        audio.removeEventListener('canplaythrough', onProgress);
        audio.removeEventListener('loadeddata', onProgress);
        audio.removeEventListener('seeked', onProgress);
        audio.removeEventListener('error', onError);
        if (timeoutId !== null) clearTimeout(timeoutId);
        if (pollId !== null) clearInterval(pollId);
      };
      const finish = (result) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(result);
      };
      function onProgress() {
        if (ready()) finish({ ok: true });
      }
      function onError() {
        finish({ ok: false, reason: 'unreadable', message: MESSAGES.unreadable });
      }

      audio.addEventListener('canplay', onProgress);
      audio.addEventListener('canplaythrough', onProgress);
      audio.addEventListener('loadeddata', onProgress);
      audio.addEventListener('seeked', onProgress);
      audio.addEventListener('error', onError);
      timeoutId = setTimeout(() => finish({ ok: true, timedOut: true }), readyTimeoutMs);
      pollId = setInterval(() => {
        if (disposed || token !== loadToken) {
          finish({ ok: false, cancelled: true });
        } else if (ready()) {
          finish({ ok: true });
        }
      }, 40);
    });
  }

  function setErrorMessage(kind, message) {
    errorKind = kind;
    errorMessage = message || '';
  }

  function clearError() {
    errorKind = '';
    errorMessage = '';
  }

  function setAudioTime(audio, time, duration) {
    if (!audio) return;
    const max = Math.max(0, duration - 0.005);
    const target = clamp(Number.isFinite(time) ? time : 0, 0, max);
    try {
      audio.currentTime = target;
    } catch {
      /* Setting currentTime can throw before metadata is ready. */
    }
  }

  function handlePlayRejection(audio, error) {
    if (!activeTrack || activeTrack.audio !== audio) return;
    playPending = false;
    desiredPlaying = false;
    wanted = false;
    needsResync = true;
    cancelTrackFade(activeTrack);
    activeTrack.gain = 1;
    applyTrackVolume(activeTrack);
    const name = error && error.name;
    if (name === 'NotAllowedError') {
      setErrorMessage('playback', MESSAGES.blocked);
    } else if (name === 'NotSupportedError') {
      setErrorMessage('playback', MESSAGES.unsupported);
    } else {
      setErrorMessage('playback', MESSAGES.playFailed);
    }
  }

  function attemptPlay(audio) {
    if (!audio || playPending || disposed) return;
    playPending = true;
    let result;
    try {
      result = audio.play();
    } catch (error) {
      handlePlayRejection(audio, error);
      return;
    }
    if (result && typeof result.then === 'function') {
      result
        .then(() => {
          if (!activeTrack || activeTrack.audio !== audio) return;
          playPending = false;
          if (!desiredPlaying && !audio.paused) audio.pause();
          else if (desiredPlaying && audio.paused && !disposed) attemptPlay(audio);
        })
        .catch((error) => {
          handlePlayRejection(audio, error);
        });
    } else {
      playPending = false;
    }
  }

  function onActiveError() {
    if (!activeTrack || activeTrack.audio !== this) return;
    wanted = false;
    desiredPlaying = false;
    playPending = false;
    needsResync = true;
    cancelTrackFade(activeTrack);
    activeTrack.gain = 1;
    applyTrackVolume(activeTrack);
    setErrorMessage(
      'media',
      activeTrack.sourceKind === 'builtin'
        ? MESSAGES.builtinMediaError
        : MESSAGES.mediaError,
    );
    try {
      this.pause();
    } catch {
      /* Ignore pause errors on a broken media element. */
    }
  }

  function onActiveEnded() {
    if (!activeTrack || activeTrack.audio !== this || disposed || preview) return;
    const track = activeTrack;
    const plan = planFor(track);
    if (!isSegmentArrangement(plan)) return;
    if (!wanted || !hasClockState || lastState.paused || reduceMotion || getHidden()) {
      needsResync = true;
      return;
    }
    /* A media element with loop=false can reach the file end just before the
       story clock ticks over the seam. Re-seek into the current segment with
       a fresh fade instead of leaving playback stopped. */
    const expected =
      expectedFor(plan, track, lastState.storyTime) ?? track.segment.start;
    cancelTrackFade(track);
    track.wrapArmed = false;
    track.gain = 0;
    applyTrackVolume(track);
    setAudioTime(track.audio, expected, track.duration);
    needsResync = true;
    resyncFade = true;
    lastSync = null;
    sync();
  }

  /** Pauses and detaches the media element; custom object URLs optionally revoked. */
  function detachAndRelease(track, revoke = true) {
    if (!track) return;
    cancelTrackFade(track);
    track.wrapArmed = false;
    const { audio, url } = track;
    releaseAnalyserSource(audio);
    audio.removeEventListener('error', onActiveError);
    audio.removeEventListener('ended', onActiveEnded);
    try {
      audio.pause();
    } catch {
      /* Ignore pause errors while releasing the track. */
    }
    try {
      audio.removeAttribute('src');
      audio.load();
    } catch {
      /* Fake or minimal media elements may omit these methods. */
    }
    const releaseUrl =
      track.releaseUrl || (track.revokeUrl !== false ? url : '');
    if (releaseUrl && revoke) {
      try {
        revokeObjectURL(releaseUrl);
      } catch {
        /* Revoking an already-revoked URL is harmless. */
      }
    }
  }

  function releaseStash() {
    if (!stashedCustom) return;
    const { url } = stashedCustom;
    stashedCustom = null;
    try {
      revokeObjectURL(url);
    } catch {
      /* Revoking an already-revoked URL is harmless. */
    }
  }

  function pauseForInterruption() {
    if (preview) stopPreviewInternal(false);
    /* Continuous playback resumes from where it paused rather than seeking. */
    if (arrangement !== 'continuous') needsResync = true;
    if (activeTrack) {
      cancelTrackFade(activeTrack);
      activeTrack.wrapArmed = false;
      if (activeTrack.gain !== 1) {
        activeTrack.gain = 1;
        applyTrackVolume(activeTrack);
      }
      try {
        activeTrack.audio.pause();
      } catch {
        /* Ignore pause errors while the page is hidden. */
      }
    }
  }

  function onVisibilityChange() {
    if (!getHidden()) return;
    pauseForInterruption();
  }

  function onPageHide() {
    pauseForInterruption();
  }

  if (documentRef && typeof documentRef.addEventListener === 'function') {
    documentRef.addEventListener('visibilitychange', onVisibilityChange);
  }
  if (windowRef && typeof windowRef.addEventListener === 'function') {
    windowRef.addEventListener('pagehide', onPageHide);
  }

  /**
   * Swaps the loaded media element in as the active track. A custom track
   * being replaced by a built-in is parked as the session stash instead of
   * being revoked; every other replaced track is released as in Stage 3.
   */
  function adoptTrack(source, audio, duration, options = {}) {
    const previous = activeTrack;
    const keepWanted = wanted;

    /* The stash URL is being adopted, so it must not be revoked below. */
    if (source.fromStash) stashedCustom = null;

    if (previous && previous.sourceKind === 'custom' && source.sourceKind === 'builtin') {
      releaseStash();
      stashedCustom = {
        url: previous.url,
        name: previous.name,
        duration: previous.duration,
        segment: previous.segment ? { ...previous.segment } : fullSegment(previous.duration),
        file: previous.file || null,
      };
      detachAndRelease(previous, false);
    } else {
      if (previous) detachAndRelease(previous, true);
      if (source.sourceKind === 'custom') releaseStash();
    }

    let segment = fullSegment(duration);
    if (source.sourceKind === 'custom' && source.segment) {
      const checked = validateSegment(
        source.segment.start,
        source.segment.end,
        duration,
      );
      if (checked.ok) segment = checked.segment;
    }

    const track = {
      audio,
      url: source.url,
      name: source.name,
      title: source.title || source.name,
      duration,
      sourceKind: source.sourceKind,
      trackId: source.trackId || '',
      description: source.description || '',
      segment,
      file: source.file || null,
      revokeUrl: source.sourceKind === 'custom' || Boolean(options.releaseUrl),
      releaseUrl: source.sourceKind === 'custom' ? source.url : options.releaseUrl || '',
      gain: options.fadeIn ? 0 : 1,
      fadeTimer: null,
      cancelFade: null,
      wrapArmed: false,
    };
    activeTrack = track;
    playPending = false;
    lastSync = null;
    lastShouldPlay = false;
    needsResync = true;
    wanted = keepWanted;

    audio.preload = 'auto';
    applyAudioSettings(track, planFor(track));
    audio.addEventListener('error', onActiveError);
    audio.addEventListener('ended', onActiveEnded);

    if (hasClockState) sync();
    return track;
  }

  /** Shared metadata probe and adoption flow for custom and built-in sources. */
  async function loadSource(source) {
    if (disposed) return { ok: false, superseded: true };
    if (preview) stopPreviewInternal(true);
    const token = ++loadToken;
    abortActiveFetch();
    loading = true;
    loadingName = source.title || source.name || '';
    clearError();

    let audio = null;
    let result;
    let fallbackUrl = '';
    try {
      audio = createAudio();
      /* Start buffering immediately; metadata alone is not enough to start a
         seeked track cleanly on the first play() call. */
      audio.preload = 'auto';
      result = await loadAudioMetadata(audio, source.url, metadataTimeoutMs);
    } catch {
      result = { ok: false, reason: 'unreadable', message: MESSAGES.unreadable };
    }

    if (!disposed && token === loadToken && result.ok) {
      if (
        source.sourceKind === 'builtin' &&
        !hasFullSeekRange(audio, result.duration)
      ) {
        const fetched = await fetchBuiltinBlobUrl(source.url, metadataTimeoutMs);
        if (disposed || token !== loadToken) {
          if (fetched.ok) {
            try {
              revokeObjectURL(fetched.url);
            } catch {
              /* Ignore revoke errors for a superseded fallback. */
            }
          }
          result = { ok: false, cancelled: true };
        } else if (fetched.ok) {
          fallbackUrl = fetched.url;
          try {
            audio.pause();
          } catch {
            /* Candidate is not playing yet. */
          }
          result = await loadAudioMetadata(audio, fetched.url, metadataTimeoutMs);
        } else if (fetched.cancelled) {
          result = { ok: false, cancelled: true };
        }
        /* If fetching the fallback failed, keep using the direct source so
           the track can still load on browsers without fetch support. */
      }
    }

    if (!disposed && token === loadToken && result.ok) {
      const prepared = await prepareAudio(audio, result.duration, token, source);
      if (!prepared.ok) result = prepared;
    }

    const clearElement = () => {
      if (!audio) return;
      try {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      } catch {
        /* Ignore cleanup errors for a failed or superseded load. */
      }
    };

    const revokePending = () => {
      if (source.sourceKind === 'custom' && source.pendingUrl) {
        try {
          revokeObjectURL(source.url);
        } catch {
          /* Ignore revoke errors for a superseded or unreadable custom file. */
        }
      }
      if (fallbackUrl) {
        const url = fallbackUrl;
        fallbackUrl = '';
        try {
          revokeObjectURL(url);
        } catch {
          /* Ignore revoke errors for a superseded or unreadable fallback. */
        }
      }
    };

    if (disposed || token !== loadToken || result.cancelled) {
      clearElement();
      revokePending();
      return { ok: false, superseded: true };
    }

    if (!result.ok) {
      loading = false;
      loadingName = '';
      clearElement();
      revokePending();
      if (source.fromStash) {
        try {
          revokeObjectURL(source.url);
        } catch {
          /* Ignore revoke errors for an unreadable stashed file. */
        }
        stashedCustom = null;
      }
      const message =
        source.sourceKind === 'builtin'
          ? MESSAGES.builtinUnavailable
          : result.message || MESSAGES.unreadable;
      setErrorMessage('decode', message);
      return { ok: false, message: errorMessage };
    }

    /* If a track is audibly playing, ease it out before swapping elements so
       the handoff cannot hard-cut a waveform. The incoming element is already
       prebuffered, so the gap is only the short fade. */
    const previous = activeTrack;
    const audiblePrevious = Boolean(
      previous &&
        previous.audio &&
        previous.audio.paused === false &&
        (Number.isFinite(previous.gain) ? previous.gain : 1) > 0.001,
    );

    if (audiblePrevious) {
      const faded = await fadeTrack(previous, 0, fadeOutMs);
      if (disposed || token !== loadToken) {
        /* A newer load or teardown took over mid-fade. If the old element is
           still active, bring it back up so another transition can fade it
           from an audible level instead of leaving silence behind. */
        if (faded && activeTrack === previous && previous.audio.paused === false) {
          fadeTrack(previous, 1, Math.min(fadeInMs, 90));
        }
        clearElement();
        revokePending();
        return { ok: false, superseded: true };
      }
    }

    const track = adoptTrack(source, audio, result.duration, {
      fadeIn: audiblePrevious,
      releaseUrl: fallbackUrl,
    });
    fallbackUrl = '';
    loading = false;
    loadingName = '';

    if (track && activeTrack === track) {
      if (desiredPlaying && audiblePrevious && fadeInMs > 0) {
        track.gain = 0;
        applyTrackVolume(track);
        fadeTrack(track, 1, fadeInMs);
      } else if (!desiredPlaying || !audiblePrevious) {
        track.gain = 1;
        applyTrackVolume(track);
      }
    }

    if (errorKind === 'playback') {
      return { ok: false, message: errorMessage };
    }
    return {
      ok: true,
      track: {
        id: track.trackId,
        name: track.name,
        title: track.title,
        duration: track.duration,
        sourceKind: track.sourceKind,
      },
    };
  }

  async function loadFile(file) {
    if (disposed) return { ok: false, superseded: true };
    const validation = validateMp3File(file);
    if (validation) {
      setErrorMessage('validation', validation);
      return { ok: false, message: validation };
    }

    let url = '';
    try {
      url = createObjectURL(file);
    } catch {
      loading = false;
      loadingName = '';
      setErrorMessage('decode', MESSAGES.unreadable);
      return { ok: false, message: errorMessage };
    }

    return loadSource({
      sourceKind: 'custom',
      url,
      pendingUrl: true,
      name: file.name,
      title: file.name,
      trackId: '',
      description: '',
      file,
    });
  }

  /** Loads one of the bundled original soundtracks (never autoplays). */
  async function loadBuiltin(id) {
    if (disposed) return { ok: false, superseded: true };
    let spec = null;
    for (let i = 0; i < builtinTracks.length; i += 1) {
      if (builtinTracks[i].id === id) {
        spec = builtinTracks[i];
        break;
      }
    }
    if (!spec) {
      setErrorMessage('validation', MESSAGES.unknownBuiltin);
      return { ok: false, message: errorMessage };
    }
    return loadSource({
      sourceKind: 'builtin',
      url: spec.src,
      pendingUrl: false,
      name: spec.title || spec.id,
      title: spec.title || spec.id,
      trackId: spec.id,
      description: spec.description || '',
    });
  }

  /** Restores the custom MP3 kept in session memory while a built-in played. */
  async function restoreCustom() {
    if (disposed) return { ok: false, superseded: true };
    if (!stashedCustom) {
      return { ok: false, message: MESSAGES.noStashedCustom };
    }
    const stash = stashedCustom;
    return loadSource({
      sourceKind: 'custom',
      url: stash.url,
      pendingUrl: false,
      fromStash: true,
      name: stash.name,
      title: stash.name,
      trackId: '',
      description: '',
      segment: stash.segment ? { ...stash.segment } : null,
      file: stash.file || null,
    });
  }

  function removeTrack() {
    loadToken += 1;
    abortActiveFetch();
    if (preview) stopPreviewInternal(false);
    loading = false;
    loadingName = '';
    const previous = activeTrack;
    activeTrack = null;
    detachAndRelease(previous, true);
    releaseStash();
    wanted = false;
    playPending = false;
    desiredPlaying = false;
    lastSync = null;
    lastShouldPlay = false;
    resyncFade = false;
    needsResync = true;
    clearError();
    return snapshot();
  }

  function setPlaying(enabled) {
    const next = Boolean(enabled);
    if (next && !activeTrack) {
      wanted = false;
      return snapshot();
    }
    if (preview) {
      stopPreviewInternal(false);
      lastSync = null;
      lastShouldPlay = false;
      resyncFade = next;
      needsResync = true;
      if (!next && activeTrack) {
        activeTrack.gain = 1;
        applyTrackVolume(activeTrack);
      }
    }
    if (next && errorKind === 'playback') clearError();
    wanted = next;
    needsResync = true;
    if (hasClockState) sync();
    return snapshot();
  }

  function setVolume(value) {
    const next = Number(value);
    if (!Number.isFinite(next)) return snapshot();
    volume = clamp(next, 0, 1);
    if (muted && volume > 0) muted = false;
    applyTrackVolume(activeTrack);
    if (preview) applyTrackVolume(preview);
    return snapshot();
  }

  function setMuted(next) {
    muted = Boolean(next);
    applyTrackVolume(activeTrack);
    if (preview) applyTrackVolume(preview);
    return snapshot();
  }

  function toggleMute() {
    return setMuted(!muted);
  }

  function remainingToBoundary(plan, storyTime) {
    const t = clamp(
      Number.isFinite(storyTime) ? storyTime : 0,
      0,
      LOOP.duration,
    );
    const cycleRemaining = Math.max(0, LOOP.duration - t);
    if (!plan || plan.mapping !== 'natural') return cycleRemaining;
    const length = plan.segment ? Math.max(0, plan.segment.length) : 0;
    if (length <= 0 || length > LOOP.duration + 1e-9) return cycleRemaining;
    const offset = t % length;
    const naturalRemaining = offset <= 1e-9 ? length : length - offset;
    return Math.min(cycleRemaining, naturalRemaining);
  }

  function setAudioRate(audio, rate) {
    try {
      if (audio.playbackRate !== rate) audio.playbackRate = rate;
    } catch {
      /* Ignore playbackRate errors on minimal media elements. */
    }
  }

  function setArrangement(mode) {
    if (!ARRANGEMENTS.includes(mode)) {
      setErrorMessage('arrangement', MESSAGES.unknownArrangement);
      return { ok: false, message: MESSAGES.unknownArrangement, snapshot: snapshot() };
    }
    if (errorKind === 'arrangement' || errorKind === 'preview') clearError();
    if (mode === arrangement) {
      return { ok: true, message: '', snapshot: snapshot() };
    }
    if (preview) stopPreviewInternal(false);
    const previous = arrangement;
    arrangement = mode;
    const track = activeTrack;
    lastSync = null;
    lastShouldPlay = false;
    resyncFade = false;

    if (track) {
      cancelTrackFade(track);
      track.wrapArmed = false;
    }

    if (mode === 'continuous') {
      /* Keep the current playback position and run independently of the
         story clock; no seek on entry or on any later visual loop. */
      if (track) {
        track.gain = 1;
        applyTrackVolume(track);
        applyAudioSettings(track, planFor(track));
      }
      needsResync = false;
    } else {
      if (track) applyAudioSettings(track, planFor(track));
      /* Every change into or between synced arrangements re-seeks at zero
         gain and eases back in, preventing a click on the new mapping. */
      needsResync = true;
      resyncFade = true;
    }

    if (hasClockState && !disposed) sync();
    return { ok: true, message: '', snapshot: snapshot() };
  }

  function setSegment(start, end) {
    const track = activeTrack;
    if (!track) {
      return { ok: false, message: MESSAGES.segmentNeedsTrack };
    }
    if (track.sourceKind !== 'custom') {
      return { ok: false, message: MESSAGES.segmentCustomOnly };
    }
    const checked = validateSegment(start, end, track.duration);
    if (!checked.ok) {
      return { ok: false, message: checked.message };
    }
    if (preview) stopPreviewInternal(true);
    if (errorKind === 'preview') clearError();
    track.segment = { ...checked.segment };

    if (arrangement === 'fit' || arrangement === 'natural') {
      cancelTrackFade(track);
      track.wrapArmed = false;
      lastSync = null;
      lastShouldPlay = false;
      needsResync = true;
      resyncFade = true;
      if (hasClockState && !disposed) sync();
    }
    return {
      ok: true,
      message: 'Segment applied.',
      segment: { ...checked.segment },
    };
  }

  function resetSegment() {
    const track = activeTrack;
    if (!track) {
      return { ok: false, message: MESSAGES.segmentNeedsTrack };
    }
    if (track.sourceKind !== 'custom') {
      return { ok: false, message: MESSAGES.segmentCustomOnly };
    }
    return setSegment(0, track.duration);
  }

  function previewSegment(start, end) {
    const track = activeTrack;
    if (!track) {
      return { ok: false, message: MESSAGES.segmentNeedsTrack };
    }
    const checked = validateSegment(start, end, track.duration);
    if (!checked.ok) {
      return { ok: false, message: checked.message };
    }
    if (preview) stopPreviewInternal(false);
    if (errorKind === 'preview') clearError();

    let previewAudio;
    try {
      previewAudio = createAudio();
    } catch {
      setErrorMessage('preview', MESSAGES.previewFailed);
      return { ok: false, message: MESSAGES.previewFailed };
    }

    const current = {
      audio: previewAudio,
      url: track.url,
      name: track.name,
      duration: track.duration,
      start: checked.segment.start,
      end: checked.segment.end,
      gain: 0,
      fadingOut: false,
      playing: false,
      timer: null,
      metadataListener: null,
      errorListener: null,
      metaTimer: null,
    };
    preview = current;
    const token = ++previewToken;
    /* Request the shared analyser inside the triggering gesture so the
       context can resume; the element itself is routed once it is running. */
    requestAnalyser(previewAudio);

    /* Crossfade the active track down while the preview element starts. */
    if (!track.audio.paused && track.gain > 0.001) {
      cancelTrackFade(track);
      const faded = fadeTrack(track, 0, fadeOutMs);
      faded.then((completed) => {
        if (preview !== current || disposed) return;
        if (activeTrack === track && (completed || track.gain <= 0.001)) {
          try {
            track.audio.pause();
          } catch {
            /* Ignore pause errors while a preview takes over. */
          }
        }
      });
    }

    const onMeta = () => {
      if (preview !== current || token !== previewToken || disposed) return;
      if (current.metadataListener) {
        try {
          current.audio.removeEventListener('loadedmetadata', onMeta);
        } catch {
          /* Ignore listener removal errors. */
        }
        current.metadataListener = null;
      }
      if (current.metaTimer !== null) {
        clearTimeout(current.metaTimer);
        current.metaTimer = null;
      }
      if (current.playing) return;
      startPreviewPlayback(current, token);
    };
    const onError = () => {
      if (preview !== current || token !== previewToken) return;
      setErrorMessage('preview', MESSAGES.previewFailed);
      stopPreviewInternal(true);
    };
    current.metadataListener = onMeta;
    current.errorListener = onError;

    previewAudio.preload = 'auto';
    previewAudio.loop = false;
    applyTrackVolume(current);
    try {
      previewAudio.addEventListener('loadedmetadata', onMeta);
      previewAudio.addEventListener('error', onError);
    } catch {
      /* Minimal media elements may omit event methods. */
    }
    if (Number.isFinite(metadataTimeoutMs) && metadataTimeoutMs > 0) {
      current.metaTimer = setTimeout(() => {
        if (preview !== current || token !== previewToken) return;
        setErrorMessage('preview', MESSAGES.previewFailed);
        stopPreviewInternal(true);
      }, Math.min(metadataTimeoutMs, 8000));
    }
    try {
      previewAudio.src = current.url;
    } catch {
      setErrorMessage('preview', MESSAGES.previewFailed);
      stopPreviewInternal(true);
      return { ok: false, message: MESSAGES.previewFailed };
    }
    if (previewAudio.readyState >= 1) onMeta();

    return { ok: true, message: '', segment: { ...checked.segment } };
  }

  function stopPreview() {
    if (preview) stopPreviewInternal(true);
    return snapshot();
  }

  function getActiveFile() {
    return activeTrack ? activeTrack.file || null : null;
  }

  function sync(state, syncOptions = {}) {
    if (disposed) return snapshot();
    tickAnalysis();
    if (state && typeof state === 'object') {
      lastState = normalizeState(state);
      hasClockState = true;
    }
    if (syncOptions && typeof syncOptions.reduceMotion === 'boolean') {
      reduceMotion = syncOptions.reduceMotion;
    }
    if (reduceMotion && preview) stopPreviewInternal(false);

    const hidden = getHidden();
    const track = activeTrack;
    if (hidden && preview) {
      stopPreviewInternal(false);
      pauseForInterruption();
    }
    if (preview) {
      if (preview.audio) applyTrackVolume(preview);
      previewTick();
      if (preview) {
        desiredPlaying = false;
        lastShouldPlay = false;
        return snapshot();
      }
    }

    let shouldPlay = false;

    if (track) {
      const audio = track.audio;
      const plan = planFor(track);
      const continuous = plan.arrangement === 'continuous';
      shouldPlay = Boolean(
        wanted &&
          hasClockState &&
          !reduceMotion &&
          !hidden &&
          (continuous || !lastState.paused),
      );

      applyAudioSettings(track, plan);

      if (continuous) {
        /* Continuous playback owns its position: visual loops, seeks and
           scene shortcuts never move or restart it, and it plays at 1×. */
        if (track.wrapArmed) {
          cancelTrackFade(track);
          track.wrapArmed = false;
          track.gain = 1;
          applyTrackVolume(track);
        }
        setAudioRate(audio, 1);
        needsResync = false;
        resyncFade = false;
        lastSync = {
          ...lastState,
          expected: Number.isFinite(audio.currentTime) ? audio.currentTime : 0,
        };
      } else {
        const expected = expectedFor(plan, track, lastState.storyTime);
        const prev = lastSync;
        const cycleChanged = !prev || prev.cycleIndex !== lastState.cycleIndex;
        const storyJump =
          !prev ||
          Math.abs(lastState.storyTime - prev.storyTime) >
            (lastState.paused ? 0.05 : 0.5);
        const pausedChanged = !prev || prev.paused !== lastState.paused;
        const speedChanged = !prev || prev.speed !== lastState.speed;
        const playChanged = lastShouldPlay !== shouldPlay;
        const segmentMapping = isSegmentArrangement(plan);
        const segmentLength = plan.segment
          ? Math.max(0, plan.segment.length)
          : 0;
        const forwardDelta = prev ? lastState.storyTime - prev.storyTime : 0;
        const mappingWrapped = Boolean(
          segmentMapping &&
            prev &&
            Number.isFinite(prev.expected) &&
            expected < prev.expected - Math.max(0.25, segmentLength * 0.5) &&
            forwardDelta >= -1e-6 &&
            forwardDelta < Math.max(0.75, segmentLength * 0.95),
        );
        const boundary = Boolean(
          segmentMapping &&
            prev &&
            shouldPlay &&
            !pausedChanged &&
            !speedChanged &&
            (cycleChanged || mappingWrapped),
        );
        const hardSync =
          needsResync ||
          cycleChanged ||
          storyJump ||
          pausedChanged ||
          speedChanged ||
          playChanged ||
          mappingWrapped;

        if (hardSync) {
          if (track.wrapArmed) {
            cancelTrackFade(track);
            track.wrapArmed = false;
          }
          if (boundary) {
            /* Finish the seam handoff at zero gain, then ease the new pass in
               so neither the old tail nor the new downbeat can click. */
            cancelTrackFade(track);
            track.gain = 0;
            applyTrackVolume(track);
            setAudioTime(audio, expected, track.duration);
            if (shouldPlay) fadeTrack(track, 1, fadeInMs);
            resyncFade = false;
          } else if (resyncFade && shouldPlay) {
            cancelTrackFade(track);
            track.gain = 0;
            applyTrackVolume(track);
            setAudioTime(audio, expected, track.duration);
            fadeTrack(track, 1, fadeInMs);
            resyncFade = false;
          } else {
            setAudioTime(audio, expected, track.duration);
            resyncFade = false;
            if (!shouldPlay && track.gain !== 1) {
              track.gain = 1;
              applyTrackVolume(track);
            }
          }
          needsResync = false;
        } else if (shouldPlay && !audio.paused && !track.wrapArmed) {
          const drift =
            plan.arrangement === 'auto'
              ? circularDrift(audio.currentTime, expected, track.duration)
              : segmentDrift(
                  audio.currentTime,
                  expected,
                  plan.segment.start,
                  plan.segment.end,
                );
          if (Math.abs(drift) > driftTolerance) {
            setAudioTime(audio, expected, track.duration);
            driftCorrections += 1;
          }
        }

        if (
          segmentMapping &&
          shouldPlay &&
          !hardSync &&
          !track.wrapArmed &&
          !audio.paused
        ) {
          const remainingStory = remainingToBoundary(plan, lastState.storyTime);
          const wallMs =
            (remainingStory / Math.max(0.05, lastState.speed)) * 1000;
          if (wallMs > 0 && wallMs <= fadeOutMs + SEGMENT_WRAP_LOOKAHEAD_MS) {
            track.wrapArmed = true;
            cancelTrackFade(track);
            fadeTrack(track, 0, Math.min(fadeOutMs, wallMs));
          }
        }

        setAudioRate(audio, rateFor(plan, lastState.speed));
        lastSync = { ...lastState, expected };
      }
    }

    desiredPlaying = shouldPlay;
    lastShouldPlay = shouldPlay;

    if (track && !preview) {
      if (shouldPlay) {
        requestAnalyser(track.audio);
        if (track.audio.paused && !playPending) attemptPlay(track.audio);
      } else if (!track.audio.paused) {
        try {
          track.audio.pause();
        } catch {
          /* Ignore pause errors. */
        }
      }
    }

    return snapshot();
  }

  function snapshot() {
    const track = activeTrack;
    const storyTime = hasClockState ? lastState.storyTime : 0;
    const storySpeed = hasClockState ? lastState.speed : 1;
    const plan = track
      ? planFor(track, null, storySpeed)
      : resolveArrangement({
          arrangement,
          segment: null,
          duration: 0,
          storySpeed,
        });
    let audioTime = 0;
    let playing = false;
    let playbackRate = arrangement === 'continuous' ? 1 : storySpeed;
    if (track) {
      audioTime = Number.isFinite(track.audio.currentTime)
        ? Math.max(0, track.audio.currentTime)
        : 0;
      playing = Boolean(track.audio && track.audio.paused === false);
      playbackRate = Number.isFinite(track.audio.playbackRate)
        ? track.audio.playbackRate
        : playbackRate;
    }
    let expectedTime = 0;
    if (track && plan.arrangement !== 'continuous') {
      expectedTime =
        plan.arrangement === 'auto'
          ? mapStoryToAudio(storyTime, track.duration)
          : expectedPosition(plan, storyTime);
    } else if (track) {
      expectedTime = null;
    }
    const segment = track
      ? { ...track.segment }
      : fullSegment(0);

    return {
      status: track ? 'ready' : loading ? 'loading' : 'empty',
      loading,
      loadingName,
      name: track ? track.name : '',
      title: track ? track.title : '',
      description: track ? track.description : '',
      sourceKind: track ? track.sourceKind : '',
      trackId: track ? track.trackId : '',
      duration: track ? track.duration : 0,
      volume,
      muted,
      wanted,
      playing,
      error: errorMessage,
      errorKind,
      audioTime,
      expectedTime,
      playbackRate,
      storyTime,
      driftCorrections,
      url: track ? track.url : '',
      hasStashedCustom: Boolean(stashedCustom),
      stashedCustomName: stashedCustom ? stashedCustom.name : '',
      arrangement: plan.arrangement,
      effectiveMapping: plan.mapping,
      requestedMapping: plan.requestedMapping,
      planFeasible: plan.feasible,
      planWarning: plan.warning,
      requestedRate: plan.requestedRate,
      segment,
      fullSegment: fullSegment(track ? track.duration : 0),
      segmentEditable: Boolean(track && track.sourceKind === 'custom'),
      segmentIgnored:
        plan.arrangement === 'auto' || plan.arrangement === 'continuous',
      previewing: Boolean(preview),
      previewStart: preview ? preview.start : 0,
      previewEnd: preview ? preview.end : 0,
      previewTime:
        preview && Number.isFinite(preview.audio.currentTime)
          ? Math.max(0, preview.audio.currentTime)
          : 0,
      analysis: analysisState,
    };
  }

  function dispose() {
    if (disposed) return;
    if (preview) stopPreviewInternal(false);
    loadToken += 1;
    abortActiveFetch();
    loading = false;
    loadingName = '';
    detachAndRelease(activeTrack, true);
    activeTrack = null;
    releaseStash();
    disposeAnalysis();
    wanted = false;
    disposed = true;
    if (documentRef && typeof documentRef.removeEventListener === 'function') {
      documentRef.removeEventListener('visibilitychange', onVisibilityChange);
    }
    if (windowRef && typeof windowRef.removeEventListener === 'function') {
      windowRef.removeEventListener('pagehide', onPageHide);
    }
  }

  return {
    loadFile,
    loadBuiltin,
    restoreCustom,
    removeTrack,
    setPlaying,
    setVolume,
    setMuted,
    toggleMute,
    setArrangement,
    setSegment,
    resetSegment,
    previewSegment,
    stopPreview,
    getActiveFile,
    getAnalysis,
    setAnalysisQuality,
    sync,
    snapshot,
    dispose,
  };
}
