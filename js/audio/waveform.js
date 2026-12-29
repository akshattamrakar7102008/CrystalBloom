/*
 * M10 Stage 5 — pure waveform downsampling helpers.
 *
 * The UI decodes an uploaded MP3 once, then reduces channel samples into a
 * small peak envelope for the segment timeline. Keeping this calculation pure
 * makes it fast, deterministic and testable without Web Audio.
 */

export const DEFAULT_WAVEFORM_BINS = 180;

/**
 * Reduces mono samples into `bins` normalised peak values in [0, 1].
 * Returns an empty array for missing or empty input.
 */
export function buildWaveform(
  samples,
  bins = DEFAULT_WAVEFORM_BINS,
) {
  const count =
    Number.isFinite(bins) && bins > 0 ? Math.max(1, Math.floor(bins)) : 0;
  if (!count || !samples || typeof samples.length !== 'number') return [];
  const length = Math.floor(samples.length);
  if (!(length > 0)) return [];

  const peaks = new Array(count).fill(0);
  let max = 0;
  for (let i = 0; i < length; i += 1) {
    const sample = Number(samples[i]);
    const value = Number.isFinite(sample) ? Math.abs(sample) : 0;
    const bin = Math.min(count - 1, Math.floor((i * count) / length));
    if (value > peaks[bin]) peaks[bin] = value;
    if (value > max) max = value;
  }
  if (!(max > 0)) return peaks;

  for (let i = 0; i < count; i += 1) {
    const normalized = Math.min(1, peaks[i] / max);
    /* A gentle curve keeps quiet passages visible without flat-topping. */
    peaks[i] = Math.round(Math.sqrt(normalized) * 1000) / 1000;
  }
  return peaks;
}

/**
 * Mixes decoded channels into a single mono Float32Array, averaging channels
 * so stereo material does not clip or lose one side.
 */
export function mixChannels(audioBuffer) {
  if (!audioBuffer || typeof audioBuffer.numberOfChannels !== 'number') {
    return new Float32Array(0);
  }
  const channels = audioBuffer.numberOfChannels;
  const length = Math.max(0, Math.floor(audioBuffer.length) || 0);
  if (channels <= 0 || length <= 0) return new Float32Array(0);
  if (channels === 1) {
    const only = audioBuffer.getChannelData(0);
    return only && typeof only.length === 'number'
      ? only
      : new Float32Array(0);
  }
  const mixed = new Float32Array(length);
  let usable = 0;
  for (let channel = 0; channel < channels; channel += 1) {
    const data = audioBuffer.getChannelData(channel);
    if (!data || data.length < length) continue;
    usable += 1;
    for (let i = 0; i < length; i += 1) mixed[i] += data[i];
  }
  if (usable === 0) return new Float32Array(0);
  if (usable > 1) {
    for (let i = 0; i < length; i += 1) mixed[i] /= usable;
  }
  return mixed;
}
