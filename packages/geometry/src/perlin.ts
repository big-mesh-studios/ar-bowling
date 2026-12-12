/**
 * Classic Perlin noise (Ken Perlin's reference implementation, re-derived).
 *
 * `PerlinNoise` holds a shuffled permutation table; `noise2`/`noise3` sample
 * smooth gradient noise in roughly `[-1, 1]`. `fbm2` stacks octaves.
 * `swirlyPixels` renders a procedurally generated swirl texture into an
 * RGBA byte buffer, tinted toward a base hue, for a bowling-ball surface.
 */

const GRAD3: readonly (readonly [number, number, number])[] = [
  [1, 1, 0],
  [-1, 1, 0],
  [1, -1, 0],
  [-1, -1, 0],
  [1, 0, 1],
  [-1, 0, 1],
  [1, 0, -1],
  [-1, 0, -1],
  [0, 1, 1],
  [0, -1, 1],
  [0, 1, -1],
  [0, -1, -1],
  [1, 1, 0],
  [0, -1, 1],
  [-1, 1, 0],
  [0, -1, -1],
];

const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a: number, b: number, t: number): number => a + t * (b - a);

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class PerlinNoise {
  private readonly perm: Uint8Array;

  constructor(seed = 1337) {
    const random = mulberry32(seed);
    const source = Array.from({ length: 256 }, (_, index) => index);
    // Fisher-Yates shuffle.
    for (let index = source.length - 1; index > 0; index--) {
      const swap = Math.floor(random() * (index + 1));
      const tmp = source[index]!;
      source[index] = source[swap]!;
      source[swap] = tmp;
    }
    this.perm = new Uint8Array(512);
    for (let index = 0; index < 512; index++) {
      this.perm[index] = source[index & 255]!;
    }
  }

  private grad3(hash: number, x: number, y: number, z: number): number {
    const g = GRAD3[hash & 15]!;
    return g[0] * x + g[1] * y + g[2] * z;
  }

  noise3(x: number, y: number, z: number): number {
    const X = Math.floor(x) & 255;
    const Y = Math.floor(y) & 255;
    const Z = Math.floor(z) & 255;
    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);
    const zf = z - Math.floor(z);
    const u = fade(xf);
    const v = fade(yf);
    const w = fade(zf);
    const perm = this.perm;

    const aaa = perm[perm[perm[X]! + Y]! + Z]!;
    const aba = perm[perm[perm[X]! + Y + 1]! + Z]!;
    const aab = perm[perm[perm[X]! + Y]! + Z + 1]!;
    const abb = perm[perm[perm[X]! + Y + 1]! + Z + 1]!;
    const baa = perm[perm[perm[X + 1]! + Y]! + Z]!;
    const bba = perm[perm[perm[X + 1]! + Y + 1]! + Z]!;
    const bab = perm[perm[perm[X + 1]! + Y]! + Z + 1]!;
    const bbb = perm[perm[perm[X + 1]! + Y + 1]! + Z + 1]!;

    const x1 = lerp(
      this.grad3(aaa, xf, yf, zf),
      this.grad3(baa, xf - 1, yf, zf),
      u,
    );
    const x2 = lerp(
      this.grad3(aba, xf, yf - 1, zf),
      this.grad3(bba, xf - 1, yf - 1, zf),
      u,
    );
    const y1 = lerp(x1, x2, v);

    const x3 = lerp(
      this.grad3(aab, xf, yf, zf - 1),
      this.grad3(bab, xf - 1, yf, zf - 1),
      u,
    );
    const x4 = lerp(
      this.grad3(abb, xf, yf - 1, zf - 1),
      this.grad3(bbb, xf - 1, yf - 1, zf - 1),
      u,
    );
    const y2 = lerp(x3, x4, v);

    return lerp(y1, y2, w);
  }

  noise2(x: number, y: number): number {
    return this.noise3(x, y, 0);
  }

  /** Fractal Brownian motion: stacked octaves of `noise2`. */
  fbm2(x: number, y: number, octaves = 4, lacunarity = 2, gain = 0.5): number {
    let sum = 0;
    let amplitude = 1;
    let frequency = 1;
    let norm = 0;
    for (let octave = 0; octave < octaves; octave++) {
      sum += amplitude * this.noise2(x * frequency, y * frequency);
      norm += amplitude;
      amplitude *= gain;
      frequency *= lacunarity;
    }
    return norm === 0 ? 0 : sum / norm;
  }
}

export interface SwirlOptions {
  readonly seed?: number;
  readonly width?: number;
  readonly height?: number;
  /** Base hue in degrees 0…360. */
  readonly hue?: number;
  /** Swirl strength in pixels. */
  readonly swirlStrength?: number;
  /** Noise frequency. */
  readonly scale?: number;
  /** Secondary sparkle intensity 0…1. */
  readonly sparkle?: number;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue = (((h % 360) + 360) % 360) / 360;
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hueToRgb = (tIn: number): number => {
    let t = tIn;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [hueToRgb(hue + 1 / 3), hueToRgb(hue), hueToRgb(hue - 1 / 3)];
}

/**
 * Procedural swirly ball texture. Renders an equirectangular RGBA image:
 * turbulent perlin noise folds into a spiral swirl around the texture
 * center, tinted toward `hue`, with fine sparkle highlights. Output is a
 * `width × height × 4` byte array, ready for `DataTexture` or `ImageData`.
 */
export function swirlyPixels(options: SwirlOptions = {}): Uint8Array {
  const width = options.width ?? 256;
  const height = options.height ?? 128;
  const hue = options.hue ?? 220;
  const strength = options.swirlStrength ?? 26;
  const scale = options.scale ?? 3.2;
  const sparkleAmount = clamp(options.sparkle ?? 0.35, 0, 1);
  const noise = new PerlinNoise(options.seed ?? 4242);

  const pixels = new Uint8Array(width * height * 4);
  const cx = width / 2;
  const cy = height / 2;

  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      // Radial swirl displacement around the image centre, fading at edges.
      const dx = px - cx;
      const dy = py - cy;
      const dist = Math.hypot(dx, dy);
      const angle = Math.atan2(dy, dx);
      const swirlAngle = angle + strength / (dist + 8);
      const wx = cx + Math.cos(swirlAngle) * dist;
      const wy = cy + Math.sin(swirlAngle) * dist;

      const nx = (wx / width) * scale;
      const ny = (wy / height) * scale;

      // Turbulent swirly field: perlin warped by perlin.
      const warpX = noise.fbm2(nx + 5.2, ny + 1.3, 3);
      const warpY = noise.fbm2(nx - 3.7, ny + 8.4, 3);
      const value =
        noise.fbm2(nx + warpX * 1.8, ny + warpY * 1.8, 4) * 0.5 + 0.5;

      const hueShift = noise.fbm2(nx * 0.4 + 11, ny * 0.4 - 7, 2) * 24;
      const light = clamp(0.38 + value * 0.34, 0.08, 0.92);
      const sat = clamp(0.55 + value * 0.3, 0, 1);
      let [r, g, b] = hslToRgb(hue + hueShift, sat, light);

      // Fine sparkle specks.
      const sparkle = noise.noise3(px * 0.35, py * 0.35, 4.7);
      if (sparkle > 1 - sparkleAmount * 0.12) {
        const boost = clamp((sparkle - (1 - sparkleAmount * 0.12)) * 8, 0, 1);
        r = lerp(r, 1, boost * 0.7);
        g = lerp(g, 1, boost * 0.7);
        b = lerp(b, 1, boost * 0.7);
      }

      const offset = (py * width + px) * 4;
      pixels[offset] = Math.round(clamp(r, 0, 1) * 255);
      pixels[offset + 1] = Math.round(clamp(g, 0, 1) * 255);
      pixels[offset + 2] = Math.round(clamp(b, 0, 1) * 255);
      pixels[offset + 3] = 255;
    }
  }
  return pixels;
}
