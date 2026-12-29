#!/usr/bin/env python3
"""Development-time renderer for CrystalBloom's original built-in soundtracks.

This script is NOT shipped to the browser. It composes three original 48-second
soundtracks from deterministic numeric scores, renders them with NumPy at
48 kHz stereo, folds the reverb tail circularly into the opening for a seamless
loop, and encodes the result to MP3 with the ffmpeg binary bundled by
`imageio_ffmpeg` (libmp3lame). No recordings, samples or external services are
used.

Design notes for the revised Stage 4 masters:
  * No synthetic sub-bass notes, swept thump drums, timpani hits or one-second
    low pulses. Low support comes from warm cello/piano/pad voicings above
    ~100 Hz, so nothing pumps or thumps on a loop.
  * Reverb is sent through a low-cut, and the loop bus uses a circular
    high-pass/air shelf. All filtering is circular over the 48 s loop, so the
    seam stays continuous.
  * Instrument attacks are soft and the short noise swells fade to zero before
    they end. There is no full-length broadband noise/air bed: an always-on
    noise layer is heard as radio-like static even at low level, so the high
    end is left to the instruments, chimes and reverb.
  * Mastering is transparent: RMS target plus linear peak safety scaling.
    There is no tanh saturation or clipping in the signal path.

Usage:
    python tools/render_soundtracks.py                # render all three
    python tools/render_soundtracks.py --track b      # render one track
    python tools/render_soundtracks.py --check        # analyse existing MP3s

Requirements: Python 3.10+, numpy, imageio_ffmpeg (dev-time only).
"""

from __future__ import annotations

import argparse
import json
import math
import re
import subprocess
import sys
from pathlib import Path

import numpy as np

SR = 48000
DURATION = 48.0
TAIL_SECONDS = 10.0
TOTAL_SECONDS = 48.0 + TAIL_SECONDS + 6.0
N_MAIN = int(round(SR * DURATION))
N_TOTAL = int(round(SR * TOTAL_SECONDS))

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "assets" / "music"

TAU = 2.0 * math.pi


# --------------------------------------------------------------------------- #
#  Basic helpers                                                              #
# --------------------------------------------------------------------------- #

def hz(midi: float) -> float:
    return 440.0 * (2.0 ** ((midi - 69.0) / 12.0))


def db(value: float) -> float:
    return 10.0 ** (value / 20.0)


def pan_gains(pan: float) -> tuple[float, float]:
    angle = (max(-1.0, min(1.0, pan)) + 1.0) * (math.pi / 4.0)
    return math.cos(angle), math.sin(angle)


def smooth_attack(n: int, attack: int) -> np.ndarray:
    if attack <= 0:
        return np.ones(n, dtype=np.float64)
    a = min(attack, n)
    env = np.ones(n, dtype=np.float64)
    env[:a] = 0.5 - 0.5 * np.cos(np.linspace(0.0, math.pi, a, endpoint=False))
    return env


def smooth_release(n: int, release: int) -> np.ndarray:
    if release <= 0:
        return np.ones(n, dtype=np.float64)
    r = min(release, n)
    env = np.ones(n, dtype=np.float64)
    env[n - r:] = 0.5 + 0.5 * np.cos(np.linspace(0.0, math.pi, r, endpoint=True))
    return env


def ar_envelope(n: int, attack_s: float, release_s: float) -> np.ndarray:
    env = smooth_attack(n, int(attack_s * SR)) * smooth_release(n, int(release_s * SR))
    return env


class Mix:
    """Stereo float64 buffer with event placement and circular tail folding."""

    def __init__(self, total_seconds: float = TOTAL_SECONDS) -> None:
        self.buf = np.zeros((2, int(round(SR * total_seconds))), dtype=np.float64)

    def add(self, start: float, sig: np.ndarray, gain: float = 1.0, pan: float = 0.0) -> None:
        if gain <= 0.0 or sig.size == 0:
            return
        idx = int(round(start * SR))
        if idx < 0:
            sig = sig[-idx:]
            idx = 0
        length = sig.shape[-1] if sig.ndim == 2 else sig.size
        if idx >= self.buf.shape[1] or length == 0:
            return
        n = min(length, self.buf.shape[1] - idx)
        if sig.ndim == 1:
            left, right = pan_gains(pan)
            self.buf[0, idx:idx + n] += sig[:n] * gain * left
            self.buf[1, idx:idx + n] += sig[:n] * gain * right
        else:
            self.buf[:, idx:idx + n] += sig[:, :n] * gain


def fold_loop(buf: np.ndarray, main_len: int) -> np.ndarray:
    """Folds everything past `main_len` circularly back onto the opening."""
    out = buf[:, :main_len].copy()
    rest = buf[:, main_len:]
    if rest.shape[1] == 0:
        return out
    pos = 0
    while rest.shape[1] > 0:
        take = min(main_len - pos, rest.shape[1])
        out[:, pos:pos + take] += rest[:, :take]
        rest = rest[:, take:]
        pos = (pos + take) % main_len
    return out


def band_mask(freqs: np.ndarray, lo: float, hi: float, order: int = 4) -> np.ndarray:
    """Smooth zero-phase band mask (circular when used over a full loop)."""
    f = np.maximum(freqs, 1e-6)
    if lo > 0:
        low = (f / lo) ** order
        highpass = low / (1.0 + low)
    else:
        highpass = np.ones_like(f)
    if hi > 0:
        high = (f / hi) ** order
        lowpass = 1.0 / (1.0 + high)
    else:
        lowpass = np.ones_like(f)
    return highpass * lowpass


# --------------------------------------------------------------------------- #
#  Reverb                                                                     #
# --------------------------------------------------------------------------- #

def make_reverb_ir(seconds: float, decay: float, seed: int, bright: float = 5600.0) -> np.ndarray:
    rng = np.random.default_rng(seed)
    n = int(seconds * SR)
    t = np.arange(n, dtype=np.float64) / SR
    out = np.zeros((2, n), dtype=np.float64)
    for ch in range(2):
        noise = rng.standard_normal(n)
        # Gentle high-frequency damping plus a little low cut so the tail stays
        # airy instead of rumbling behind the pads.
        spec = np.fft.rfft(noise)
        freqs = np.fft.rfftfreq(n, 1.0 / SR)
        roll = 1.0 / (1.0 + (freqs / bright) ** 2)
        roll *= band_mask(freqs, 190.0, 0.0, order=2)
        noise = np.fft.irfft(spec * roll, n)
        early = np.exp(-t * decay)
        # Slow build-up avoids a hard noisy attack on the impulse response.
        build = np.minimum(1.0, t / 0.014)
        # Fade the tail to exact zero so truncation never adds a tiny edge.
        tail = smooth_release(n, int(0.30 * SR))
        out[ch] = noise * early * build * tail
    out /= np.sqrt(np.mean(out ** 2) * n + 1e-20)
    return out


def add_reverb(dry: np.ndarray, wet_gain: float, ir: np.ndarray, low_cut: float = 200.0) -> np.ndarray:
    """Adds a high-passed reverb send to the dry mix (dry path stays intact)."""
    n_dry = dry.shape[1]
    n_out = n_dry + ir.shape[1] - 1
    n_fft = 1 << int(math.ceil(math.log2(max(2, n_out))))
    out = np.zeros((2, n_out), dtype=np.float64)
    out[:, :n_dry] = dry
    freqs = np.fft.rfftfreq(n_fft, 1.0 / SR)
    if low_cut > 0:
        r = (freqs / low_cut) ** 2
        send_hp = r / (1.0 + r)
    else:
        send_hp = np.ones_like(freqs)
    for ch in range(2):
        send = np.fft.rfft(dry[ch], n_fft) * send_hp
        i = np.fft.rfft(ir[ch], n_fft)
        wet = np.fft.irfft(send * i, n_fft)[:n_out]
        out[ch] += wet * wet_gain
    return out


# --------------------------------------------------------------------------- #
#  Instruments                                                                #
# --------------------------------------------------------------------------- #

def pad_note(
    freq: float,
    hold: float,
    *,
    attack: float = 2.2,
    release: float = 3.2,
    bright: float = 0.55,
    detune: float = 0.0045,
    voices: int = 3,
    rng: np.random.Generator,
    shimmer: float = 0.0,
) -> np.ndarray:
    """Slow, detuned additive pad. Returns stereo (2, n)."""
    total = hold + release
    n = int(total * SR)
    t = np.arange(n, dtype=np.float64) / SR
    env = ar_envelope(n, attack, release)
    out = np.zeros((2, n), dtype=np.float64)
    spreads = np.linspace(-0.65, 0.65, voices)
    for v in range(voices):
        det = 1.0 + detune * (v - (voices - 1) / 2.0) / max(1.0, (voices - 1) / 2.0)
        phase = rng.uniform(0, TAU)
        mono = np.zeros(n, dtype=np.float64)
        # Slow amplitude breathing per voice.
        breath = 1.0 + 0.06 * np.sin(TAU * (0.045 + 0.011 * v) * t + phase)
        for h in range(1, 9):
            amp = 1.0 / (h ** (1.55 - 0.45 * bright))
            if h % 2 == 0:
                amp *= 0.72
            if shimmer > 0 and h >= 4:
                amp *= 1.0 + shimmer * 2.0
            f = freq * h * det * (1.0 + 0.0006 * h * h * bright)
            mono += amp * np.sin(TAU * f * t + phase * (h * 0.7 + 0.3))
        mono *= breath
        pan = spreads[v] * 0.8
        left, right = pan_gains(pan)
        out[0] += mono * left
        out[1] += mono * right
    out /= max(1.0, voices * 1.35)
    return out * env


def strings_note(
    freq: float,
    hold: float,
    *,
    attack: float = 0.9,
    release: float = 1.6,
    bright: float = 0.8,
    voices: int = 4,
    vibrato: float = 0.0022,
    rng: np.random.Generator,
) -> np.ndarray:
    """Warm ensemble string-like voice. Returns stereo (2, n)."""
    total = hold + release
    n = int(total * SR)
    t = np.arange(n, dtype=np.float64) / SR
    env = ar_envelope(n, attack, release)
    out = np.zeros((2, n), dtype=np.float64)
    spreads = np.linspace(-0.72, 0.72, voices)
    harmonics = 14
    for v in range(voices):
        det = 1.0 + 0.0052 * (v - (voices - 1) / 2.0) / max(1.0, (voices - 1) / 2.0)
        vib_phase = rng.uniform(0, TAU)
        vib_rate = 4.6 + 0.55 * v
        # Integrate vibrato into phase so the pitch drift is musical.
        vibr = vibrato * np.sin(TAU * vib_rate * t + vib_phase)
        base_phase = TAU * freq * det * (t + np.cumsum(vibr) / SR)
        mono = np.zeros(n, dtype=np.float64)
        for h in range(1, harmonics + 1):
            if freq * h > 15000.0:
                break
            cutoff = 2.0 + 18.0 * bright
            amp = (1.0 / h) / (1.0 + (h / cutoff) ** 2.2)
            mono += amp * np.sin(h * base_phase + rng.uniform(0, TAU))
        left, right = pan_gains(spreads[v] * 0.85)
        out[0] += mono * left
        out[1] += mono * right
    out /= max(1.0, voices * 1.7)
    return out * env


def choir_note(
    freq: float,
    hold: float,
    *,
    attack: float = 1.2,
    release: float = 2.2,
    rng: np.random.Generator,
) -> np.ndarray:
    """Soft vowel-like pad for the Celestial Bloom climax."""
    total = hold + release
    n = int(total * SR)
    t = np.arange(n, dtype=np.float64) / SR
    env = ar_envelope(n, attack, release)
    out = np.zeros((2, n), dtype=np.float64)
    formants = [(1, 1.0), (2, 0.42), (3, 0.5), (4, 0.22), (5, 0.26), (6, 0.1), (8, 0.08)]
    for v, spread in enumerate((-0.55, 0.0, 0.55)):
        det = 1.0 + 0.0038 * (v - 1)
        drift = 1.0 + 0.0018 * np.sin(TAU * (4.8 + 0.3 * v) * t + rng.uniform(0, TAU))
        phase = TAU * freq * det * (t + np.cumsum(drift - 1.0) / SR)
        mono = np.zeros(n, dtype=np.float64)
        for h, a in formants:
            fh = freq * h
            # Very light formant colouring around 700 Hz and 1.2 kHz.
            colour = (
                0.75
                + 0.55 * math.exp(-((fh - 620.0) / 420.0) ** 2)
                + 0.35 * math.exp(-((fh - 1250.0) / 520.0) ** 2)
            )
            mono += a * colour * np.sin(h * phase + rng.uniform(0, TAU))
        left, right = pan_gains(spread * 0.8)
        out[0] += mono * left
        out[1] += mono * right
    out /= 4.6
    return out * env


def piano_note(
    freq: float,
    hold: float,
    *,
    gain: float = 1.0,
    pan: float = 0.0,
    brightness: float = 0.55,
    rng: np.random.Generator,
) -> tuple[np.ndarray, float, float]:
    """Felt-piano-like additive note. Returns (mono, gain, pan)."""
    total = min(hold + 1.9, 5.2)
    n = int(total * SR)
    t = np.arange(n, dtype=np.float64) / SR
    base_tau = float(np.clip(2.4 * (220.0 / max(60.0, freq)) ** 0.32, 0.9, 3.4))
    inharm = 0.00038
    partials = 14
    sig = np.zeros(n, dtype=np.float64)
    # Two gently detuned strings per note give a soft felt chorus and keep the
    # tone from sounding like a single static oscillator.
    for detune, level in ((-0.00055, 0.62), (0.00060, 0.38)):
        for k in range(1, partials + 1):
            fk = freq * k * math.sqrt(1.0 + inharm * k * k) * (1.0 + detune)
            if fk > 10000.0:
                break
            amp = level * (1.0 / (k ** (1.38 - 0.42 * brightness))) * (0.88 if k == 2 else 1.0)
            tau = base_tau / (1.0 + 0.38 * (k - 1))
            # Higher partials speak slightly later and faster.
            rise = 1.0 - np.exp(-t / (0.006 + 0.0018 * k))
            sig += amp * rise * np.exp(-t / tau) * np.sin(TAU * fk * t + rng.uniform(0, TAU))
    sig /= 1.05
    # Soft felt hammer noise: high-passed by removing its moving average so it
    # adds presence instead of a low knock/thump.
    hammer_n = min(n, int(0.024 * SR))
    if hammer_n > 16:
        noise = rng.standard_normal(hammer_n)
        body = np.convolve(noise, np.ones(18) / 18.0, mode="same")
        th = noise - body
        th = np.convolve(th, np.ones(4) / 4.0, mode="same")
        th *= np.exp(-np.arange(hammer_n) / (0.0045 * SR))
        th *= smooth_attack(hammer_n, int(0.0015 * SR))
        sig[:hammer_n] += th * 0.055 * (0.7 + 0.5 * brightness)
    # Gentle final fades so notes never click on or off.
    sig *= smooth_attack(n, int(0.004 * SR))
    sig *= smooth_release(n, int(0.55 * SR))
    return sig, gain, pan


def bell_note(
    freq: float,
    hold: float,
    *,
    gain: float = 1.0,
    pan: float = 0.0,
    glass: float = 0.5,
    rng: np.random.Generator,
) -> tuple[np.ndarray, float, float]:
    """Soft glass-chime / celesta pluck. Returns (mono, gain, pan)."""
    total = min(max(hold, 1.2) + 2.0, 5.2)
    n = int(total * SR)
    t = np.arange(n, dtype=np.float64) / SR
    ratios = [1.0, 2.0, 2.76, 4.07, 5.4, 7.1]
    amps = [
        1.0,
        0.24 - 0.06 * glass,
        0.16 + 0.12 * glass,
        0.035 + 0.065 * glass,
        0.035 * glass,
        0.012 * glass,
    ]
    taus = [1.6, 1.15, 0.85, 0.58, 0.42, 0.3]
    sig = np.zeros(n, dtype=np.float64)
    for ratio, amp, tau in zip(ratios, amps, taus):
        fk = freq * ratio
        if fk > 11000.0 or amp <= 0.001:
            continue
        decay = tau * (1.15 if freq < 500 else 0.9)
        # Slight paired detune makes the chime shimmer rather than pierce.
        sig += amp * np.exp(-t / decay) * (
            0.62 * np.sin(TAU * fk * (1.0 - 0.0007) * t + rng.uniform(0, TAU))
            + 0.38 * np.sin(TAU * fk * (1.0 + 0.0007) * t + rng.uniform(0, TAU))
        )
    attack_s = 0.007 + 0.003 * (1.0 - glass)
    sig *= smooth_attack(n, int(attack_s * SR)) * smooth_release(n, int(0.5 * SR))
    return sig, gain, pan


def band_noise(
    seconds: float,
    f_lo: float,
    f_hi: float,
    seed: int,
    *,
    slope: float = 4.0,
) -> np.ndarray:
    """Stereo band-limited noise with smooth edges. Returns (2, n).

    When `seconds` equals the 48 s loop length the FFT-generated signal is
    periodic over the loop, so it folds and repeats without a seam.
    """
    rng = np.random.default_rng(seed)
    n = int(round(seconds * SR))
    freqs = np.fft.rfftfreq(n, 1.0 / SR)
    centre = math.sqrt(f_lo * f_hi)
    width = max(1e-6, math.log(f_hi / f_lo) / 2.0)
    with np.errstate(divide="ignore"):
        logf = np.log(np.maximum(freqs, 1e-3))
    mask = 1.0 / (
        1.0
        + np.exp(
            np.clip((np.abs(logf - math.log(centre)) / width - 1.0) * slope, -30, 30)
        )
    )
    mask[freqs < 12.0] = 0.0
    out = np.zeros((2, n), dtype=np.float64)
    for ch in range(2):
        spec = np.fft.rfft(rng.standard_normal(n)) * mask
        sig = np.fft.irfft(spec, n)
        out[ch] = sig / (np.sqrt(np.mean(sig ** 2)) + 1e-12)
    return out


def riser(
    seconds: float,
    f_lo: float,
    f_hi: float,
    seed: int,
    hold_power: float = 2.4,
    release_s: float = 0.38,
) -> np.ndarray:
    """Rising airy swell that peaks just before its end and fades to zero.

    The release taper is essential: a swell that stops at full noise amplitude
    creates an audible click. Returns stereo (2, n).
    """
    n = int(round(seconds * SR))
    t = np.arange(n, dtype=np.float64) / SR
    progress = t / max(1e-6, seconds)
    low = band_noise(seconds, f_lo, (f_lo * f_hi) ** 0.5, seed)
    high = band_noise(seconds, (f_lo * f_hi) ** 0.5, f_hi, seed + 1)
    mix = low * (1.0 - progress) * 0.65 + high * (0.25 + 0.75 * progress)
    env = progress ** hold_power
    env *= smooth_attack(n, int(0.08 * SR))
    release = min(max(0.18, release_s), max(0.18, seconds * 0.4))
    env *= smooth_release(n, int(release * SR))
    return mix * env


# --------------------------------------------------------------------------- #
#  Track scores                                                               #
# --------------------------------------------------------------------------- #

def track_cosmic_awakening() -> Mix:
    """Track A - Cosmic Awakening. Ethereal, spacious ambient in D minor."""
    rng = np.random.default_rng(4101)
    mix = Mix()

    # ---- Warm pad sections (landmarks: 0, 9.6, 20.6, 27, 32.45, 38.8, 42) ----
    # Voicings sit from D3 upward with low chord tones gently weighted, so the
    # harmony feels deep and spacious without a sub-bass drone or pumping.
    pads = [
        (0.0, 13.0, [50, 53, 57, 62, 64, 69], 0.42, 3.0, 5.0, 0.56),      # Dm(add9)
        (9.6, 13.0, [46, 53, 58, 62, 65, 69], 0.44, 2.8, 4.6, 0.60),      # Bbmaj7
        (20.6, 8.8, [43, 50, 55, 57, 62, 65], 0.43, 2.2, 4.0, 0.58),      # Gm9/D
        (27.0, 7.0, [50, 57, 62, 64, 69], 0.46, 2.0, 3.4, 0.64),          # Dsus2
        (32.45, 8.4, [46, 53, 58, 60, 65, 69, 74], 0.50, 2.2, 4.4, 0.70), # Bbmaj9 warm bloom
        (38.8, 6.6, [50, 53, 57, 62, 64, 69], 0.48, 2.4, 4.2, 0.64),      # Dm(add9) glow
        (42.0, 5.2, [50, 55, 57, 62, 64], 0.36, 2.6, 4.8, 0.50),          # Dsus4 dissolution
    ]
    for start, hold, notes, gain, attack, release, bright in pads:
        for note in notes:
            if note < 50:
                w = 0.30
            elif note < 58:
                w = 0.44
            else:
                w = 0.50
            sig = pad_note(
                hz(note), hold, attack=attack, release=release, bright=bright,
                voices=3, rng=rng, shimmer=0.12 if note >= 60 else 0.0,
            )
            mix.add(start, sig, gain * w)

    # High shimmer layer for the crystal / bloom half.
    for start, hold, notes, gain in [
        (20.6, 12.0, [74, 81, 88], 0.10),
        (32.45, 11.0, [77, 82, 84, 89], 0.14),
        (42.0, 4.5, [74, 81], 0.08),
    ]:
        for note in notes:
            sig = pad_note(
                hz(note), hold, attack=2.4, release=4.0, bright=0.82,
                detune=0.006, voices=2, rng=rng, shimmer=0.28,
            )
            mix.add(start, sig, gain)

    # ---- Glassy arpeggio 9.6 - 20.6 (aurora landscape unfolds) ----
    arp_notes = [
        69, 74, 77, 81, 84, 81, 77, 74, 65, 70, 74, 77,
        81, 77, 74, 70, 67, 72, 74, 79, 82, 79, 74, 72,
    ]
    step = 0.458
    t0 = 9.6
    for i, note in enumerate(arp_notes):
        start = t0 + i * step
        gain = 0.16 + 0.06 * math.sin(math.pi * i / len(arp_notes))
        sig, g, pan = bell_note(
            hz(note), 1.7, gain=gain, pan=0.52 * math.sin(i * 1.7), glass=0.44, rng=rng,
        )
        mix.add(start, sig, g, pan)
        if i % 4 == 0:
            sig2, g2, pan2 = bell_note(
                hz(note + 12), 1.8, gain=gain * 0.28, pan=-0.4, glass=0.62, rng=rng,
            )
            mix.add(start + 0.03, sig2, g2, pan2)

    # ---- Sparse crystal pings around the shard & formation sections ----
    pings = [
        (0.9, 86), (3.4, 81), (7.6, 89), (10.6, 84), (13.9, 86), (17.1, 81),
        (19.4, 89), (21.05, 86), (22.75, 93), (24.55, 89), (26.15, 96),
        (28.4, 86), (29.05, 93), (29.62, 98), (30.9, 93), (31.75, 86),
        (34.02, 89), (34.46, 93), (35.6, 86), (37.25, 82), (39.3, 77),
        (41.15, 86), (43.5, 81), (45.0, 74), (46.4, 77),
    ]
    for start, note in pings:
        sig, g, pan = bell_note(
            hz(note), 2.4, gain=0.11, pan=0.52 * math.sin(start * 0.9), glass=0.72, rng=rng,
        )
        mix.add(start, sig, g, pan)

    # A slow two-note motif floating through the first half.
    for start, note, gain in [
        (2.2, 77, 0.12), (4.6, 74, 0.10), (11.2, 81, 0.11), (14.8, 77, 0.10),
        (18.4, 79, 0.09), (21.8, 84, 0.10), (25.4, 81, 0.09), (33.4, 86, 0.11),
        (36.6, 81, 0.10), (40.2, 77, 0.09), (44.1, 74, 0.08),
    ]:
        sig = pad_note(
            hz(note), 2.8, attack=0.8, release=2.6, bright=0.74,
            voices=2, rng=rng, shimmer=0.18,
        )
        mix.add(start, sig, gain)

    # ---- Air, swells and release markers ----
    for start, seconds, f_lo, f_hi, gain, seed in [
        (0.0, 9.6, 5500, 14000, 0.028, 4110),
        (9.6, 11.0, 4500, 12000, 0.024, 4111),
        (20.6, 6.4, 6000, 15000, 0.022, 4112),
        (26.0, 3.28, 1200, 9000, 0.095, 4113),
        (31.0, 3.4, 900, 10000, 0.095, 4114),
        (33.9, 0.95, 700, 8000, 0.070, 4115),
        (36.4, 2.4, 1000, 9500, 0.060, 4116),
    ]:
        mix.add(start, riser(seconds, f_lo, f_hi, seed), gain)

    # No full-length air bed: a constant broadband noise layer sounds like
    # radio static in this ambient mix. The short swells above provide air.

    return mix


def track_crystal_dreams() -> Mix:
    """Track B - Crystal Dreams. Dreamy felt piano + chimes, 80 BPM, 16 bars."""
    rng = np.random.default_rng(5202)
    mix = Mix()
    beat = 60.0 / 80.0          # 0.75 s
    bar = 4.0 * beat            # 3.0 s
    eighth = beat / 2.0         # 0.375 s

    # One chord per bar (MIDI). [root bass, [chord tones...]]
    chords = [
        ("Db", 37, [49, 53, 56, 60, 63]),   # 1  Dbadd9     0s
        ("Bbm", 34, [46, 53, 58, 61, 65]),  # 2  Bbm        3s
        ("Gb", 42, [49, 54, 58, 61, 65]),   # 3  Gbadd9     6s
        ("Ab", 44, [51, 56, 60, 63, 68]),   # 4  Ab         9s
        ("Db", 37, [49, 53, 56, 60, 65]),   # 5  Db         12s
        ("Gb", 42, [49, 54, 58, 61, 66]),   # 6  Gb         15s
        ("Bbm", 34, [46, 53, 58, 61, 65]),  # 7  Bbm        18s
        ("Ab", 44, [51, 56, 60, 63, 70]),   # 8  Ab         21s
        ("Gb", 42, [49, 54, 58, 61, 65]),   # 9  Gb         24s
        ("Ab", 44, [51, 56, 60, 63, 68]),   # 10 Ab         27s
        ("Db", 37, [49, 53, 56, 60, 65]),   # 11 Db         30s
        ("Gb", 42, [49, 54, 58, 61, 66]),   # 12 Gb         33s
        ("Ab", 44, [51, 56, 60, 63, 68]),   # 13 Ab         36s
        ("Db", 37, [49, 53, 56, 60, 65]),   # 14 Db (peak)  39s
        ("Bbm", 34, [46, 53, 58, 61, 65]),  # 15 Bbm        42s
        ("Ab", 44, [51, 56, 60, 63, 68]),   # 16 Ab -> seam 45s
    ]

    # ---- Soft warm pad (enters bar 3, grows through bar 14, thins bars 15-16) ----
    pad_gains = [
        0.0, 0.0, 0.15, 0.18, 0.21, 0.23, 0.25, 0.27,
        0.29, 0.31, 0.34, 0.36, 0.38, 0.40, 0.31, 0.23,
    ]
    for b in range(2, 16):
        _name, _bass, tones = chords[b]
        hold = bar + 0.5
        for note in tones[1:]:
            sig = pad_note(
                hz(note), hold, attack=1.2, release=2.4, bright=0.60,
                detune=0.004, voices=3, rng=rng,
            )
            weight = 0.34 if note < 58 else 0.46
            mix.add(b * bar, sig, pad_gains[b] * weight)

    # ---- Felt piano left hand: flowing broken chords, voiced upward ----
    # Every broken-chord note is lifted to at least E3 (MIDI 52, ~165 Hz).
    # The low pad root supplies the harmonic foundation; there are no sub-bass
    # pulses or repeated low piano thumps underneath the arpeggio.
    for b in range(16):
        _name, bass, tones = chords[b]
        arc = 0.72 + 0.34 * math.sin(math.pi * (b + 0.5) / 16.0)
        if b == 13:
            arc = 1.12
        raw_hand = [
            bass + 12, tones[0], tones[2], tones[1],
            tones[2], tones[0], tones[3] - 12, tones[1],
        ]
        hand = []
        for note in raw_hand:
            while note < 52:
                note += 12
            hand.append(note)
        # Pattern: sparse in bars 1-3, flowing from bar 4.
        for j in range(8):
            if b < 3 and j not in (0, 3, 6):
                continue
            if b >= 15 and j not in (0, 2, 4, 6):
                continue
            note = hand[j % len(hand)]
            onset = b * bar + j * eighth + (0.010 if j % 2 else 0.0)
            vel = (0.70 if j in (0, 4) else 0.46) * arc
            sig, g, pan = piano_note(
                hz(note), 2.2, gain=vel,
                pan=-0.22 + 0.12 * math.sin(j * 1.3 + b),
                brightness=0.54, rng=rng,
            )
            mix.add(onset, sig, 0.46, pan)

    # ---- Right-hand melody (bar-relative beat, MIDI, velocity, hold) ----
    melodies: dict[int, list[tuple[float, int, float, float]]] = {
        0: [(1.0, 72, 0.42, 2.2), (2.5, 68, 0.34, 1.8)],
        1: [(0.5, 70, 0.36, 2.0), (2.0, 73, 0.4, 2.2)],
        2: [(1.0, 70, 0.36, 1.8), (2.5, 68, 0.34, 2.0)],
        3: [(0.5, 72, 0.42, 2.4), (2.0, 75, 0.38, 1.8)],
        4: [(1.0, 77, 0.46, 2.4), (2.5, 75, 0.38, 1.8)],
        5: [(0.5, 73, 0.4, 2.0), (2.0, 70, 0.36, 2.0)],
        6: [(0.75, 73, 0.42, 2.2), (2.25, 77, 0.46, 2.0)],
        7: [(1.0, 75, 0.44, 2.2), (2.5, 72, 0.38, 1.8)],
        8: [(0.5, 74, 0.44, 2.0), (1.75, 77, 0.48, 2.2), (3.0, 81, 0.5, 1.8)],
        9: [(0.5, 80, 0.5, 2.2), (2.0, 75, 0.42, 2.0), (3.25, 72, 0.4, 1.6)],
        10: [(0.5, 77, 0.52, 2.2), (2.0, 81, 0.56, 2.4), (3.25, 80, 0.44, 1.6)],
        11: [(0.5, 78, 0.5, 2.2), (2.0, 73, 0.42, 2.0), (3.0, 70, 0.38, 1.6)],
        12: [(0.5, 75, 0.5, 2.0), (1.75, 80, 0.56, 2.2), (3.0, 75, 0.44, 1.8)],
        13: [(0.5, 77, 0.56, 2.2), (1.75, 84, 0.58, 2.2), (3.0, 80, 0.48, 1.8)],
        14: [(1.0, 77, 0.46, 2.2), (2.5, 73, 0.4, 2.0)],
        15: [(1.0, 72, 0.38, 2.2), (2.75, 68, 0.32, 1.8)],
    }
    for b, notes in melodies.items():
        for offset, note, vel, hold in notes:
            sig, g, pan = piano_note(
                hz(note), hold, gain=vel, pan=0.12 + 0.10 * math.sin(note),
                brightness=0.64, rng=rng,
            )
            mix.add(b * bar + offset * beat, sig, 0.64, pan)

    # ---- Delicate chimes / celesta ----
    chime_events: list[tuple[float, int, float]] = []
    chime_plan = {
        3: [(1.75, 80), (3.0, 75)],
        4: [(0.5, 84), (2.0, 80), (3.25, 77)],
        5: [(1.0, 82), (2.75, 78)],
        6: [(0.25, 82), (1.5, 85), (3.0, 77)],
        7: [(0.75, 80), (2.25, 84)],
        8: [(1.25, 81), (2.5, 86), (3.25, 77)],
        9: [(0.25, 80), (1.5, 87), (2.75, 84)],
        10: [(1.25, 84), (2.5, 89), (3.25, 81)],
        11: [(0.75, 85), (2.0, 90), (3.25, 78)],
        12: [(0.25, 80), (1.5, 87), (2.75, 84)],
        13: [(1.25, 84), (2.25, 92), (3.25, 87)],
        14: [(1.5, 81), (3.0, 77)],
        15: [(1.25, 80), (3.0, 75)],
    }
    for b, events in chime_plan.items():
        for offset, note in events:
            chime_events.append((b * bar + offset * beat, note, 0.11 if b < 8 else 0.14))
    for start, note, gain in chime_events:
        sig, g, pan = bell_note(
            hz(note), 2.3, gain=gain, pan=0.48 * math.sin(start * 0.8 + note),
            glass=0.78, rng=rng,
        )
        mix.add(start, sig, g, pan)

    # A tiny starlight sparkle pair near the seam so 48 -> 0 blooms gently.
    for start, note in [(47.4, 85), (47.82, 80)]:
        sig, g, pan = bell_note(
            hz(note), 2.0, gain=0.065, pan=0.4, glass=0.82, rng=rng,
        )
        mix.add(start, sig, g, pan)

    # ---- Gentle build noise into 27-34.4 (no full-length air bed) ----
    for start, seconds, f_lo, f_hi, gain, seed in [
        (25.5, 2.6, 1200, 8000, 0.060, 5212),
        (31.8, 3.0, 1000, 10000, 0.075, 5213),
        (35.6, 3.2, 1000, 9500, 0.050, 5214),
    ]:
        mix.add(start, riser(seconds, f_lo, f_hi, seed), gain)

    return mix


def track_celestial_bloom() -> Mix:
    """Track C - Celestial Bloom. Emotional cinematic build, 60 BPM, 12 bars."""
    rng = np.random.default_rng(6303)
    mix = Mix()
    bar = 4.0
    bars = 12
    # Chord per bar (D major / B minor, resolving home).
    # (bass midi, [pad tones])
    chords = [
        (38, [50, 54, 57, 62, 64, 69]),       # 1  0s   Dadd9
        (35, [47, 54, 59, 62, 66, 69]),       # 2  4s   Bm7
        (43, [50, 55, 59, 62, 67, 69]),       # 3  8s   Gadd9  (landscape enters 9.6)
        (45, [52, 57, 61, 64, 69, 71]),       # 4  12s  A
        (47, [54, 59, 62, 66, 69, 74]),       # 5  16s  Bm
        (43, [50, 55, 59, 62, 67, 74]),       # 6  20s  G      (shards 20.6)
        (45, [52, 57, 61, 64, 69, 76]),       # 7  24s  A
        (47, [54, 59, 62, 66, 71, 74]),       # 8  28s  Bm     (formation 27, pulse 29.28)
        (38, [50, 57, 62, 66, 69, 74, 78]),   # 9  32s  D      (grand bloom 32.45)
        (43, [50, 55, 59, 62, 67, 71, 79]),   # 10 36s  G      (climax)
        (45, [52, 57, 61, 64, 69, 76]),       # 11 40s  A      (lake hold 38.8-42)
        (38, [50, 54, 57, 62, 64, 69, 74]),   # 12 44s  Dadd9 -> dissolve into opening D
    ]
    # Dynamic arc per bar for the strings/pad.
    arcs = [0.34, 0.38, 0.44, 0.48, 0.52, 0.56, 0.60, 0.68, 0.86, 0.88, 0.66, 0.42]

    # ---- Strings pad (whole track) ----
    for b, (_bass, tones) in enumerate(chords):
        start = b * bar
        gain = arcs[b]
        hold = bar if b < 11 else 3.4
        for note in tones:
            if note < 52:
                weight = 0.30
            elif note < 60:
                weight = 0.40
            else:
                weight = 0.48
            sig = strings_note(
                hz(note), hold, attack=0.65 if b < 8 else 0.42,
                release=1.2 if b < 8 else 1.7,
                bright=0.68 + 0.28 * (gain - 0.34) / 0.54,
                voices=4, rng=rng,
            )
            mix.add(start, sig, gain * weight)

    # ---- Warm low strings (cello/bass range, no sub-bass sine layer) ----
    for b, (bass, _tones) in enumerate(chords):
        start = b * bar
        gain = 0.30 + 0.20 * arcs[b]
        low_midi = bass if bass >= 43 else bass + 12
        low_sig = strings_note(
            hz(low_midi), bar * 0.92, attack=0.55, release=1.3,
            bright=0.48, voices=3, vibrato=0.0018, rng=rng,
        )
        mix.add(start, low_sig, gain)

    # ---- Choir enters at the bloom build and peaks in bars 9-10 ----
    choir_gains = [0, 0, 0, 0, 0, 0, 0, 0.16, 0.34, 0.36, 0.24, 0.10]
    for b in range(7, 12):
        _bass, tones = chords[b]
        for note in tones[-3:]:
            sig = choir_note(
                hz(note + 12 if note < 66 else note), bar * 0.94,
                attack=1.0, release=2.0, rng=rng,
            )
            mix.add(b * bar, sig, choir_gains[b] * (0.5 if note < 70 else 0.38))

    # ---- Cinematic lead line (strings) from bar 7 into the resolution ----
    lead_notes: list[tuple[float, float, int, float]] = [
        # start(s), hold(s), midi, gain
        (27.0, 2.0, 71, 0.14), (29.0, 2.0, 74, 0.17), (31.0, 1.6, 76, 0.21),
        (32.45, 2.2, 78, 0.28), (34.6, 1.8, 76, 0.24), (36.0, 2.0, 79, 0.30),
        (38.0, 2.0, 78, 0.27), (40.0, 2.2, 76, 0.22), (42.0, 1.8, 73, 0.16),
        (44.0, 2.6, 74, 0.11),
    ]
    for start, hold, note, gain in lead_notes:
        sig = strings_note(
            hz(note), hold, attack=0.28, release=1.0, bright=0.92,
            voices=3, vibrato=0.0032, rng=rng,
        )
        mix.add(start, sig, gain)
        sig_oct = strings_note(
            hz(note + 12), hold, attack=0.35, release=1.0, bright=0.84,
            voices=2, vibrato=0.0028, rng=rng,
        )
        mix.add(start, sig_oct, gain * 0.24)

    # ---- Arpeggio / ostinato: enters 9.6, builds, thins after 42 ----
    def arp_sequence(b: int) -> list[int]:
        _bass, tones = chords[b]
        upper = [n for n in tones if n >= 54]
        if len(upper) < 3:
            upper = tones[-3:]
        seq = [upper[0], upper[1], upper[2], upper[1], upper[0] + 12, upper[2], upper[1], upper[2]]
        return seq

    arp_times: list[tuple[float, int, float]] = []
    # Free-flowing first phrase (9.6 - 20.0): quarter/half-note arpeggio.
    t = 9.6
    idx = 0
    while t < 19.95:
        b = min(bars - 1, int(t // bar))
        seq = arp_sequence(b)
        note = seq[idx % len(seq)]
        if idx % 4 == 0:
            arp_times.append((t, note, 0.12))
        t += 0.5
        idx += 1
    # Ostinato from 20.0 (shards) to 42.0 in sixteenths, layered in dynamics.
    t = 20.0
    idx = 0
    while t < 42.0 - 1e-6:
        b = min(bars - 1, int(t // bar))
        seq = arp_sequence(b)
        note = seq[idx % len(seq)]
        if 20.0 <= t < 27.0:
            gain = 0.11 + 0.015 * math.sin(idx * 0.4)
            every = 2
        elif 27.0 <= t < 32.0:
            gain = 0.13 + 0.02 * math.sin(idx * 0.35)
            every = 2
        else:
            gain = 0.15 + 0.045 * (t - 32.0) / 6.8
            every = 1
        if idx % every == 0:
            arp_times.append((t, note + (12 if idx % 8 == 4 else 0), gain))
        t += 0.25
        idx += 1
    for start, note, gain in arp_times:
        sig, g, pan = bell_note(
            hz(note), 0.95, gain=gain, pan=0.42 * math.sin(start * 1.1),
            glass=0.30, rng=rng,
        )
        mix.add(start, sig, g, pan)

    # ---- Piano / celesta accents during the bloom and the dissolution ----
    piano_events: list[tuple[float, int, float]] = [
        (28.0, 62, 0.34), (29.28, 74, 0.46), (30.0, 78, 0.44), (31.0, 74, 0.42),
        (32.45, 74, 0.56), (33.2, 81, 0.5), (34.4, 78, 0.52), (35.2, 81, 0.46),
        (36.0, 79, 0.54), (37.0, 83, 0.5), (38.0, 81, 0.48), (38.8, 78, 0.46),
        (40.0, 76, 0.42), (41.0, 73, 0.38), (42.0, 76, 0.36), (43.0, 73, 0.32),
        (44.0, 74, 0.34), (45.0, 69, 0.28), (45.5, 66, 0.26), (46.0, 64, 0.24),
        (46.5, 62, 0.22), (47.0, 57, 0.2), (47.5, 62, 0.18),
    ]
    for start, note, vel in piano_events:
        sig, g, pan = piano_note(
            hz(note), 2.0, gain=vel, pan=0.10, brightness=0.62, rng=rng,
        )
        mix.add(start, sig, 0.58, pan)

    # High bells doubling the climax melody.
    for start, note, gain in [
        (29.28, 86, 0.12), (32.45, 86, 0.15), (34.4, 90, 0.13), (36.0, 91, 0.15),
        (38.0, 90, 0.12), (40.0, 88, 0.11), (42.0, 85, 0.09), (44.0, 86, 0.08),
        (20.6, 79, 0.08), (24.0, 81, 0.08), (27.0, 83, 0.09),
    ]:
        sig, g, pan = bell_note(
            hz(note), 2.4, gain=gain, pan=0.45 * math.sin(start), glass=0.58, rng=rng,
        )
        mix.add(start, sig, g, pan)

    # The old one-second low pulse and timpani-style thumps are deliberately
    # absent: the build now comes from strings, choir, piano, arpeggios,
    # lead melody and fading air swells only.

    # ---- Tension swells into formation / bloom / release ----
    for start, seconds, f_lo, f_hi, gain, seed, power in [
        (0.0, 9.6, 450, 6000, 0.055, 6320, 1.6),
        (16.0, 11.0, 700, 9000, 0.075, 6321, 1.8),
        (25.8, 3.48, 900, 10000, 0.140, 6322, 2.4),
        (31.0, 1.45, 900, 10000, 0.130, 6323, 2.4),
        (33.3, 1.1, 800, 10000, 0.150, 6324, 2.2),
        (39.5, 2.5, 900, 8000, 0.060, 6325, 1.6),
    ]:
        mix.add(start, riser(seconds, f_lo, f_hi, seed, hold_power=power), gain)

    # No full-length air bed: a constant broadband noise layer sounds like
    # radio static. High-frequency detail comes from strings, choir, bells,
    # piano and reverb instead.

    return mix


TRACKS = {
    "a": {
        "id": "cosmic-awakening",
        "title": "Cosmic Awakening",
        "file": "cosmic-awakening.mp3",
        "render": track_cosmic_awakening,
        "seed": 4101,
        "wet": 0.42,
        "wet_low_cut": 180.0,
        "reverb": (4.8, 1.25, 4102, 6200.0),
        "rms_db": -20.0,
    },
    "b": {
        "id": "crystal-dreams",
        "title": "Crystal Dreams",
        "file": "crystal-dreams.mp3",
        "render": track_crystal_dreams,
        "seed": 5202,
        "wet": 0.30,
        "wet_low_cut": 220.0,
        "reverb": (4.0, 1.7, 5203, 6500.0),
        "rms_db": -19.0,
    },
    "c": {
        "id": "celestial-bloom",
        "title": "Celestial Bloom",
        "file": "celestial-bloom.mp3",
        "render": track_celestial_bloom,
        "seed": 6303,
        "wet": 0.34,
        "wet_low_cut": 200.0,
        "reverb": (4.4, 1.45, 6304, 6200.0),
        "rms_db": -18.5,
    },
}


# --------------------------------------------------------------------------- #
#  Mastering, encoding, analysis                                              #
# --------------------------------------------------------------------------- #

def apply_bus_tone(main: np.ndarray) -> np.ndarray:
    """Circular high-pass + gentle air shelf over one exact loop."""
    n = main.shape[1]
    freqs = np.fft.rfftfreq(n, 1.0 / SR)
    # Fourth-order high-pass around 40 Hz removes sub rumble cleanly while
    # leaving cello-range fundamentals (>= 98 Hz) essentially untouched.
    ratio = (freqs / 40.0) ** 2
    highpass = (ratio / (1.0 + ratio)) ** 2
    # Gentle +1.8 dB high shelf above ~3 kHz for clarity on small speakers.
    air = (freqs / 3200.0) ** 2
    shelf = 10.0 ** (1.8 * (air / (1.0 + air)) / 20.0)
    gain = highpass * shelf
    out = np.empty_like(main)
    for ch in range(2):
        out[ch] = np.fft.irfft(np.fft.rfft(main[ch]) * gain, n)
    return out


def master(main: np.ndarray, target_rms_db: float, peak_ceiling_db: float = -1.5) -> np.ndarray:
    """Loop-safe tone shaping plus transparent RMS/peak gain staging.

    No waveshaping, saturation or hard limiting is applied: if the target RMS
    would push a peak above the ceiling, the whole loop is scaled down
    linearly. That preserves waveform shape and keeps transitions between the
    three built-in tracks predictable.
    """
    x = apply_bus_tone(main)
    rms = math.sqrt(float(np.mean(x ** 2)) + 1e-20)
    x *= db(target_rms_db) / rms
    ceiling = db(peak_ceiling_db)
    peak = float(np.max(np.abs(x)))
    if peak > ceiling:
        x *= ceiling / peak
    return x


def encode_mp3(main: np.ndarray, out_path: Path, title: str) -> None:
    import imageio_ffmpeg  # imported lazily so --check can run without it

    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    interleaved = np.ascontiguousarray(main.T.astype("<f4"))
    cmd = [
        ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
        "-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", "pipe:0",
        "-c:a", "libmp3lame", "-q:a", "0", "-ar", str(SR), "-ac", "2",
        "-map_metadata", "-1", "-metadata", f"title={title}",
        "-metadata", "artist=CrystalBloom", "-metadata", "album=CrystalBloom",
        "-id3v2_version", "3",
        str(out_path),
    ]
    proc = subprocess.run(cmd, input=interleaved.tobytes(), capture_output=True)
    if proc.returncode != 0:
        raise RuntimeError(f"ffmpeg failed for {out_path.name}: {proc.stderr.decode(errors='replace')}")


def decode_pcm(path: Path) -> np.ndarray:
    import imageio_ffmpeg

    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [
        ffmpeg, "-hide_banner", "-loglevel", "error", "-i", str(path),
        "-f", "f32le", "-ar", str(SR), "-ac", "2", "pipe:1",
    ]
    proc = subprocess.run(cmd, capture_output=True)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.decode(errors="replace"))
    data = np.frombuffer(proc.stdout, dtype="<f4")
    return data.reshape(-1, 2).T.astype(np.float64)


def band_rms_dbfs(pcm: np.ndarray, lo: float, hi: float) -> float:
    """Stereo RMS in dBFS for a frequency band over the whole loop."""
    n = pcm.shape[1]
    freqs = np.fft.rfftfreq(n, 1.0 / SR)
    mask = band_mask(freqs, lo, hi, order=6)
    power = 0.0
    for ch in range(2):
        band = np.fft.irfft(np.fft.rfft(pcm[ch]) * mask, n)
        power += float(np.mean(band ** 2))
    rms = math.sqrt(power / pcm.shape[0] + 1e-20)
    return round(20.0 * math.log10(max(rms, 1e-12)), 2)


def low_band_pulse_db(pcm: np.ndarray, lo: float = 25.0, hi: float = 140.0) -> float:
    """How much the low band's short-term level rises above its median.

    A steady, non-pumping low end keeps this small. Recurring bass pulses or
    thumps make the 95th percentile much louder than the median.
    """
    n = pcm.shape[1]
    freqs = np.fft.rfftfreq(n, 1.0 / SR)
    mask = band_mask(freqs, lo, hi, order=6)
    low = np.zeros_like(pcm)
    for ch in range(2):
        low[ch] = np.fft.irfft(np.fft.rfft(pcm[ch]) * mask, n)
    power = np.mean(low ** 2, axis=0)
    win = int(0.10 * SR)
    hop = int(0.025 * SR)
    cs = np.concatenate([[0.0], np.cumsum(power)])
    frames = (np.arange(0, n - win, hop))
    ms = (cs[frames + win] - cs[frames]) / win
    levels = 10.0 * np.log10(np.maximum(ms, 1e-20))
    return round(float(np.percentile(levels, 95) - np.median(levels)), 2)


def quiet_high_band_metrics(pcm: np.ndarray, lo: float = 2500.0, hi: float = 12000.0) -> tuple[float, float]:
    """High-band noise floor and spectral flatness in the quietest frames.

    Splits the loop into 250 ms frames (50% overlap), selects the quietest
    decile by full-band RMS, and measures the 2.5-12 kHz band there. A constant
    broadband noise bed shows up as a high level (around -35 dBFS) with
    noise-like flatness (~0.3-0.4); natural music in quiet passages is much
    lower and dominated by tonal partials (flatness near zero).
    """
    n = pcm.shape[1]
    w = int(0.25 * SR)
    freqs = np.fft.rfftfreq(n, 1.0 / SR)
    mask = band_mask(freqs, lo, hi, order=6)
    hf = np.empty_like(pcm)
    for ch in range(2):
        hf[ch] = np.fft.irfft(np.fft.rfft(pcm[ch]) * mask, n)
    starts = np.arange(0, n - w + 1, w // 2)
    full_power = np.array([float(np.mean(pcm[:, s:s + w] ** 2)) for s in starts])
    hf_power = np.array([float(np.mean(hf[:, s:s + w] ** 2)) for s in starts])
    quiet = np.argsort(full_power)[:max(1, len(starts) // 10)]
    quiet_hf_db = 10.0 * math.log10(max(float(np.median(hf_power[quiet])), 1e-24))
    window = np.hanning(w)
    fw = np.fft.rfftfreq(w, 1.0 / SR)
    hb = (fw >= lo) & (fw <= hi)
    flats = []
    for i in quiet:
        s = int(starts[i])
        seg = pcm[:, s:s + w].mean(axis=0) * window
        band_spec = (np.abs(np.fft.rfft(seg)) ** 2)[hb]
        flat = math.exp(float(np.mean(np.log(band_spec + 1e-30)))) / (float(np.mean(band_spec)) + 1e-30)
        flats.append(flat)
    return round(quiet_hf_db, 2), round(float(np.mean(flats)), 4)


def measure_loudness(path: Path) -> dict:
    """Reads integrated LUFS and true peak from ffmpeg's EBU R128 meter."""
    import imageio_ffmpeg

    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [
        ffmpeg, "-hide_banner", "-nostats", "-i", str(path),
        "-filter_complex", "ebur128=peak=true", "-f", "null", "-",
    ]
    proc = subprocess.run(cmd, capture_output=True)
    text = proc.stderr.decode(errors="replace")
    lufs = None
    peak = None
    for match in re.finditer(r"^\s*I:\s+(-?[0-9.]+)\s+LUFS", text, re.MULTILINE):
        lufs = float(match.group(1))
    for match in re.finditer(r"^\s*Peak:\s+(-?[0-9.]+)\s+dBFS", text, re.MULTILINE):
        peak = float(match.group(1))
    return {
        "lufs_integrated": round(lufs, 1) if lufs is not None else None,
        "true_peak_dbfs": round(peak, 1) if peak is not None else None,
    }


def analyse_track(pcm: np.ndarray) -> dict:
    n = pcm.shape[1]
    rms = math.sqrt(float(np.mean(pcm ** 2)) + 1e-20)
    peak = float(np.max(np.abs(pcm)))
    full_rms_db = 20.0 * math.log10(max(rms, 1e-12))
    low_band_db = band_rms_dbfs(pcm, 25.0, 140.0)
    sub_bass_db = band_rms_dbfs(pcm, 25.0, 80.0)
    # Seam step compared with typical sample-to-sample steps near both ends.
    seam_step = float(np.max(np.abs(pcm[:, 0] - pcm[:, -1])))
    local_steps = np.abs(np.diff(np.concatenate([pcm[:, -480:], pcm[:, :480]], axis=1), axis=1))
    typical_step = float(np.percentile(local_steps, 99.5)) + 1e-12
    head = math.sqrt(float(np.mean(pcm[:, :int(0.05 * SR)] ** 2)) + 1e-20)
    tail = math.sqrt(float(np.mean(pcm[:, -int(0.05 * SR):] ** 2)) + 1e-20)
    quiet_hf_db, quiet_hf_flat = quiet_high_band_metrics(pcm)
    return {
        "samples": int(n),
        "seconds": round(n / SR, 6),
        "peak_dbfs": round(20.0 * math.log10(max(peak, 1e-12)), 2),
        "rms_dbfs": round(full_rms_db, 2),
        "low_band_rms_dbfs": low_band_db,
        "low_band_below_full_db": round(full_rms_db - low_band_db, 2),
        "sub_bass_rms_dbfs": sub_bass_db,
        "sub_bass_below_full_db": round(full_rms_db - sub_bass_db, 2),
        "low_band_pulse_db": low_band_pulse_db(pcm),
        "dc_offset": round(float(np.max(np.abs(pcm.mean(axis=1)))), 6),
        "seam_step_over_p995_local": round(seam_step / typical_step, 3),
        "head_50ms_rms_dbfs": round(20.0 * math.log10(max(head, 1e-12)), 2),
        "tail_50ms_rms_dbfs": round(20.0 * math.log10(max(tail, 1e-12)), 2),
        "quiet_hf_rms_dbfs": quiet_hf_db,
        "quiet_hf_flatness": quiet_hf_flat,
        "clipped_samples": int(np.sum(np.abs(pcm) >= 0.999)),
    }


def analyse_file(path: Path) -> dict:
    pcm = decode_pcm(path)
    report = analyse_track(pcm)
    report.update(measure_loudness(path))
    return report


def render_track(key: str, out_dir: Path) -> dict:
    spec = TRACKS[key]
    print(f"[{key}] composing {spec['title']} ...", flush=True)
    mix = spec["render"]()
    ir = make_reverb_ir(*spec["reverb"][:2], spec["reverb"][2], spec["reverb"][3])
    wet = add_reverb(mix.buf, spec["wet"], ir, low_cut=spec.get("wet_low_cut", 200.0))
    folded = fold_loop(wet, N_MAIN)
    main = master(folded, spec["rms_db"])
    out_path = out_dir / spec["file"]
    encode_mp3(main, out_path, spec["title"])
    report = analyse_file(out_path)
    report.update({
        "id": spec["id"], "title": spec["title"], "file": spec["file"],
        "bytes": out_path.stat().st_size,
    })
    print(
        f"[{key}] {spec['file']} -> {report['seconds']}s, {report['bytes']} bytes, "
        f"RMS {report['rms_dbfs']} dBFS, peak {report['peak_dbfs']} dBFS, "
        f"LUFS {report['lufs_integrated']}, seam ratio {report['seam_step_over_p995_local']}",
        flush=True,
    )
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--track", choices=["a", "b", "c", "all"], default="all")
    parser.add_argument("--out", type=Path, default=OUT_DIR)
    parser.add_argument("--report", type=Path, default=None)
    parser.add_argument("--check", action="store_true", help="analyse existing MP3s only")
    args = parser.parse_args()

    keys = ["a", "b", "c"] if args.track == "all" else [args.track]
    reports = []
    if args.check:
        for key in keys:
            spec = TRACKS[key]
            path = args.out / spec["file"]
            rep = analyse_file(path)
            rep.update({
                "id": spec["id"], "title": spec["title"], "file": spec["file"],
                "bytes": path.stat().st_size,
            })
            reports.append(rep)
            print(f"[{key}] {spec['file']}: {rep}")
    else:
        for key in keys:
            reports.append(render_track(key, args.out))

    print(json.dumps(reports, indent=2))
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(reports, indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
