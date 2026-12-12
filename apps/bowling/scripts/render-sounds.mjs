/**
 * Renders every game sound procedurally to OGG Vorbis.
 *
 * Pure-JS synthesis (oscillators, seeded noise, envelopes, simple filters,
 * struck-pin clusters, chimes) → temp WAV → `ffmpeg -c:a libvorbis`.
 * Output: `apps/bowling/public/sounds/<name>.ogg`.
 *
 * Run: `node scripts/render-sounds.mjs` (or `pnpm sound:render`).
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SR = 44_100;
const OUT_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../public/sounds",
);
const TMP_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../.sound-tmp",
);

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const seconds = (s) => Math.max(1, Math.round(s * SR));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function silence(lengthSeconds) {
  return new Float32Array(seconds(lengthSeconds));
}

function mix(target, source, offsetSamples = 0, gain = 1) {
  for (let i = 0; i < source.length; i++) {
    const at = i + offsetSamples;
    if (at >= target.length) break;
    target[at] += source[i] * gain;
  }
  return target;
}

function envelope(
  len,
  attack = 0.002,
  release = 0.1,
  sustainLevel = 1,
  sustainTime = 0,
) {
  const out = new Float32Array(len);
  const a = seconds(attack);
  const r = seconds(release);
  const s = seconds(sustainTime);
  for (let i = 0; i < len; i++) {
    let level;
    if (i < a) level = i / a;
    else if (i < a + s) level = sustainLevel;
    else if (i < len - r) level = sustainLevel;
    else level = sustainLevel * Math.max(0, (len - i) / r);
    out[i] = level;
  }
  return out;
}

function expDecay(len, tau) {
  const out = new Float32Array(len);
  const k = 1 / (tau * SR);
  for (let i = 0; i < len; i++) out[i] = Math.exp(-i * k);
  return out;
}

function sine(len, freq, phase = 0, sweepTo = null) {
  const out = new Float32Array(len);
  let p = phase;
  for (let i = 0; i < len; i++) {
    const t = i / len;
    const f = sweepTo === null ? freq : freq + (sweepTo - freq) * t;
    p += (2 * Math.PI * f) / SR;
    out[i] = Math.sin(p);
  }
  return out;
}

function noise(len, random, smoothness = 0) {
  const out = new Float32Array(len);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const white = random() * 2 - 1;
    last = last + (1 - smoothness) * (white - last);
    out[i] = smoothness === 0 ? white : last;
  }
  return out;
}

function lowpass(input, cutoff, passes = 1) {
  const rc = 1 / (2 * Math.PI * cutoff);
  const dt = 1 / SR;
  const alpha = dt / (rc + dt);
  let current = Float32Array.from(input);
  const totalPasses = Math.max(1, passes);
  for (let pass = 0; pass < totalPasses; pass++) {
    let state = 0;
    for (let i = 0; i < current.length; i++) {
      state += alpha * (current[i] - state);
      current[i] = state;
    }
  }
  return current;
}

function highpass(input, cutoff) {
  const lp = lowpass(input, cutoff);
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) out[i] = input[i] - lp[i];
  return out;
}

function applyEnvelope(signal, env) {
  const out = new Float32Array(signal.length);
  for (let i = 0; i < signal.length; i++) out[i] = signal[i] * (env[i] ?? 0);
  return out;
}

function normalize(signal, peak = 0.89) {
  let max = 0;
  for (const value of signal) max = Math.max(max, Math.abs(value));
  if (max === 0) return signal;
  const gain = peak / max;
  for (let i = 0; i < signal.length; i++) signal[i] *= gain;
  return signal;
}

function applyGain(signal, gain) {
  for (let i = 0; i < signal.length; i++) signal[i] *= gain;
  return signal;
}

// ---------------------------------------------------------------------------
// Pin clatter: clustered micro-impacts with inharmonic pings.
// ---------------------------------------------------------------------------

function pinClick(random, intensity = 1, brightness = 1) {
  const len = seconds(0.09);
  const body = applyEnvelope(
    mix(
      applyGain(noise(len, random, 0.4), 0.8),
      sine(len, (1800 + random() * 1400) * brightness, 0, null),
      0,
      0.5,
    ),
    expDecay(len, 0.012),
  );
  const filtered = highpass(lowpass(body, 3800 * brightness), 400);
  return applyGain(filtered, intensity);
}

function pinPing(random, freq, intensity = 1) {
  const len = seconds(0.3);
  const ping = applyEnvelope(
    sine(len, freq * (0.95 + random() * 0.1)),
    expDecay(len, 0.09),
  );
  return applyGain(ping, intensity * 0.35);
}

function clatter(
  lengthSeconds,
  random,
  density,
  intensity = 1,
  brightness = 1,
) {
  const out = silence(lengthSeconds);
  const total = seconds(lengthSeconds);
  const clicks = Math.round(density * lengthSeconds);
  // Clustered bursts rather than evenly spaced clicks.
  let at = seconds(0.005);
  for (let i = 0; i < clicks && at < total - seconds(0.05); i++) {
    const click = pinClick(
      random,
      intensity * (0.5 + random() * 0.5),
      brightness,
    );
    mix(out, click, at, 1);
    // Pingy resonance on some strikes.
    if (random() < 0.4) {
      const ping = pinPing(random, 900 + random() * 2400, intensity);
      mix(out, ping, at + seconds(0.004), 1);
    }
    // Bursts: short gaps inside clusters, longer between.
    const inCluster = random() < 0.65;
    at += inCluster
      ? seconds(0.012 + random() * 0.03)
      : seconds(0.05 + random() * 0.12);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Chimes for fanfares.
// ---------------------------------------------------------------------------

function chime(freq, lengthSeconds, random, intensity = 1) {
  const len = seconds(lengthSeconds);
  const fundamental = applyEnvelope(
    sine(len, freq),
    expDecay(len, lengthSeconds * 0.4),
  );
  const partial2 = applyEnvelope(
    sine(len, freq * 2.01, 0.4),
    expDecay(len, lengthSeconds * 0.25),
  );
  const partial3 = applyEnvelope(
    sine(len, freq * 3.98, 1.1),
    expDecay(len, lengthSeconds * 0.15),
  );
  const shimmer = applyEnvelope(
    applyGain(noise(len, random, 0.8), 0.12),
    expDecay(len, lengthSeconds * 0.1),
  );
  const out = silence(lengthSeconds);
  mix(out, fundamental, 0, intensity);
  mix(out, partial2, 0, intensity * 0.4);
  mix(out, partial3, 0, intensity * 0.22);
  mix(out, shimmer, 0, intensity * 0.3);
  return out;
}

function arpeggio(notes, stepSeconds, lengthSeconds, random, intensity = 1) {
  const out = silence(lengthSeconds);
  notes.forEach((freq, index) => {
    const note = chime(
      freq,
      Math.max(0.25, lengthSeconds - index * stepSeconds),
      random,
      intensity,
    );
    mix(out, note, seconds(index * stepSeconds), 1);
  });
  return out;
}

// ---------------------------------------------------------------------------
// Sounds
// ---------------------------------------------------------------------------

function renderThrow(random) {
  const len = seconds(0.45);
  const out = silence(0.45);
  // Whoosh: swept noise band + soft thud at release.
  const whoosh = applyEnvelope(
    noise(len, random, 0.5),
    (() => {
      const env = new Float32Array(len);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        env[i] = Math.sin(Math.PI * t) * (1 - t * 0.4);
      }
      return env;
    })(),
  );
  const band = highpass(lowpass(whoosh, 1800), 250);
  mix(out, applyGain(band, 0.5), 0, 1);
  // Soft palm thump.
  const thumpLen = seconds(0.12);
  const thump = applyEnvelope(
    sine(thumpLen, 120, 0, 60),
    expDecay(thumpLen, 0.05),
  );
  mix(out, thump, seconds(0.01), 0.5);
  return normalize(out, 0.8);
}

function renderPinHit(random) {
  const out = silence(0.35);
  mix(out, pinClick(random, 1.2, 1.1), seconds(0.002), 1);
  mix(out, pinPing(random, 1300 + random() * 800, 1), seconds(0.004), 1);
  mix(out, pinPing(random, 2600 + random() * 900, 0.6), seconds(0.008), 1);
  return normalize(out, 0.85);
}

function renderClatter(random, seedShift = 0, density = 22, intensity = 1) {
  void seedShift;
  const out = clatter(0.65, random, density, intensity, 1);
  return normalize(out, 0.85);
}

function renderPinStrike(random) {
  const out = silence(1.2);
  // Hard initial clack + dense scatter + ringing tail.
  mix(out, pinClick(random, 1.3, 1.2), seconds(0.002), 1);
  mix(out, clatter(0.9, random, 38, 1.1, 1.05), seconds(0.004), 1);
  mix(out, pinPing(random, 1500, 0.8), seconds(0.01), 1);
  mix(out, pinPing(random, 3100, 0.5), seconds(0.015), 1);
  return normalize(out, 0.92);
}

function renderBumper(random) {
  const out = silence(0.32);
  const len = seconds(0.32);
  // Low thump + short bright rebound ping.
  const thump = applyEnvelope(sine(len, 95, 0, 55), expDecay(len, 0.06));
  mix(out, thump, 0, 0.9);
  const click = pinClick(random, 0.8, 1.3);
  mix(out, click, seconds(0.003), 0.5);
  const ping = applyEnvelope(
    sine(seconds(0.2), 520),
    expDecay(seconds(0.2), 0.07),
  );
  mix(out, ping, seconds(0.004), 0.25);
  return normalize(out, 0.85);
}

function renderGutter(random) {
  const out = silence(0.55);
  const len = seconds(0.55);
  // Sliding slosh + soft clunk at the bottom.
  const slide = applyEnvelope(
    noise(len, random, 0.85),
    (() => {
      const env = new Float32Array(len);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        env[i] = Math.pow(1 - t, 1.5) * (0.4 + 0.6 * Math.sin(t * Math.PI * 3));
      }
      return env;
    })(),
  );
  mix(out, applyGain(lowpass(slide, 500), 0.55), 0, 1);
  const clunkLen = seconds(0.15);
  const clunk = applyEnvelope(
    sine(clunkLen, 110, 0, 70),
    expDecay(clunkLen, 0.05),
  );
  mix(out, clunk, seconds(0.18), 0.55);
  return normalize(out, 0.75);
}

function renderStrike(random) {
  const out = silence(1.3);
  mix(out, pinClick(random, 1.3, 1.2), seconds(0.002), 1);
  mix(out, clatter(0.5, random, 30, 0.9, 1.05), seconds(0.004), 1);
  // Neon fanfare arpeggio.
  mix(
    out,
    arpeggio([523.25, 659.25, 783.99, 1046.5], 0.075, 1.1, random, 0.55),
    seconds(0.12),
    1,
  );
  return normalize(out, 0.92);
}

function renderSpare(random) {
  const out = silence(0.9);
  mix(out, pinClick(random, 1.1, 1.1), seconds(0.002), 1);
  mix(out, clatter(0.35, random, 18, 0.7, 1), seconds(0.004), 1);
  mix(out, arpeggio([523.25, 783.99], 0.09, 0.7, random, 0.5), seconds(0.1), 1);
  return normalize(out, 0.85);
}

function renderFrame(random) {
  const out = silence(0.5);
  mix(out, arpeggio([440, 554.37], 0.08, 0.4, random, 0.4), 0, 1);
  return normalize(out, 0.6);
}

function renderGameOver(random) {
  const out = silence(1.5);
  mix(
    out,
    arpeggio([392, 523.25, 659.25, 783.99, 1046.5], 0.1, 1.4, random, 0.55),
    0,
    1,
  );
  return normalize(out, 0.9);
}

function renderRolling(random) {
  // One second, seamless-ish loop: filtered noise + low rumble, ends blend.
  const len = seconds(1.0);
  const base = noise(len, random, 0.92);
  const filtered = lowpass(base, 320);
  const rumble = applyGain(sine(len, 42), 0.25);
  const out = silence(1.0);
  mix(out, filtered, 0, 0.55);
  mix(out, rumble, 0, 0.4);
  // Crossfade last 50 ms into first for a smoother loop.
  const fade = seconds(0.05);
  const snapshot = Float32Array.from(out);
  for (let i = 0; i < fade; i++) {
    const t = i / fade;
    const end = out.length - fade + i;
    out[i] = out[i] * t + snapshot[end] * (1 - t);
    out[end] = out[end] * (1 - t) + snapshot[i] * t;
  }
  return normalize(out, 0.7);
}

// ---------------------------------------------------------------------------
// WAV writing + ffmpeg
// ---------------------------------------------------------------------------

function writeWav(path, samples) {
  const length = samples.length;
  const buffer = Buffer.alloc(44 + length * 2);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + length * 2, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(SR, 24);
  buffer.writeUInt32LE(SR * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(length * 2, 40);
  for (let i = 0; i < length; i++) {
    const value = clamp(samples[i], -1, 1);
    buffer.writeInt16LE(Math.round(value * 32767), 44 + i * 2);
  }
  writeFileSync(path, buffer);
}

const sounds = {
  throw: renderThrow,
  "pin-hit": renderPinHit,
  "pin-clatter-1": (r) => renderClatter(r, 1, 22, 1),
  "pin-clatter-2": (r) => renderClatter(r, 2, 18, 0.9),
  "pin-clatter-3": (r) => renderClatter(r, 3, 26, 1.05),
  "pin-strike": renderPinStrike,
  bumper: renderBumper,
  gutter: renderGutter,
  strike: renderStrike,
  spare: renderSpare,
  frame: renderFrame,
  "game-over": renderGameOver,
  rolling: renderRolling,
};

mkdirSync(OUT_DIR, { recursive: true });
mkdirSync(TMP_DIR, { recursive: true });

let seed = 100;
for (const [name, render] of Object.entries(sounds)) {
  const random = mulberry32(seed++);
  const samples = render(random);
  const wavPath = join(TMP_DIR, `${name}.wav`);
  const oggPath = join(OUT_DIR, `${name}.ogg`);
  writeWav(wavPath, samples);
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-hide_banner",
      "-loglevel",
      "error",
      "-i",
      wavPath,
      "-c:a",
      "libvorbis",
      "-q:a",
      "4",
      oggPath,
    ],
    { stdio: "inherit" },
  );
  console.log(`rendered ${name}.ogg`);
}

rmSync(TMP_DIR, { recursive: true, force: true });
