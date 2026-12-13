/**
 * Procedural textures for the alley: glossy lane boards and glowing neon
 * signage. No image assets; the pure pixel generation runs in the asset worker,
 * while the DOM-dependent sign lettering stays on the main thread.
 */

import { DataTexture, Texture } from "@random-mesh/rmsl/scene";
import { PerlinNoise } from "@ar-bowling/geometry";
import type { TextureData } from "./asset-protocol";

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export interface WoodTextureOptions {
  readonly width?: number;
  readonly height?: number;
  readonly seed?: number;
  readonly boards?: number;
  /** Darkest grain colour, 0…1 RGB. */
  readonly dark?: readonly [number, number, number];
  /** Brightest grain colour, 0…1 RGB. */
  readonly light?: readonly [number, number, number];
  /** Overall brightness multiplier. */
  readonly brightness?: number;
}

export const LANE_WOOD_OPTIONS: WoodTextureOptions = {
  seed: 2026,
  boards: 38,
  dark: [0.16, 0.09, 0.05],
  light: [0.62, 0.36, 0.19],
  brightness: 1.15,
};

export const APPROACH_WOOD_OPTIONS: WoodTextureOptions = {
  seed: 881,
  boards: 26,
  dark: [0.09, 0.065, 0.05],
  light: [0.34, 0.24, 0.16],
  brightness: 0.95,
  height: 512,
};

/**
 * Generates the RGBA pixels for a long, glossy lane finish: narrow boards,
 * dark seams and stretched grain. Pure, so the worker can run it.
 */
export function woodPixels(
  options: WoodTextureOptions = {},
  onProgress?: (done: number, total: number) => void,
): TextureData {
  const width = options.width ?? 256;
  const height = options.height ?? 1024;
  const boards = Math.max(4, options.boards ?? 36);
  const dark = options.dark ?? [0.14, 0.075, 0.045];
  const light = options.light ?? [0.52, 0.3, 0.17];
  const brightness = options.brightness ?? 1;
  const noise = new PerlinNoise(options.seed ?? 2026);
  const pixels = new Uint8Array(width * height * 4);

  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const boardCoordinate = (px / width) * boards;
      const board = Math.floor(boardCoordinate);
      const within = boardCoordinate - board;
      // Dark seams between boards, with a tiny specular bevel.
      const seam =
        within < 0.035 || within > 0.965
          ? 0.45
          : within < 0.08 || within > 0.92
            ? 0.82
            : 1;

      const boardTone = ((board * 37) % 13) / 12;
      const grain =
        noise.fbm2(px * 0.055 + board * 19.7, py * 0.007, 3) * 0.5 + 0.5;
      const fleck =
        noise.noise2(px * 0.9 + board * 5.1, py * 0.045) * 0.5 + 0.5;

      let value =
        (0.2 + boardTone * 0.18 + grain * 0.42 + fleck * 0.2) * brightness;
      value = clamp(value * seam, 0, 1);

      const r = lerp(dark[0], light[0], value);
      const g = lerp(dark[1], light[1], value);
      const b = lerp(dark[2], light[2], value);

      const offset = (py * width + px) * 4;
      pixels[offset] = Math.round(clamp(r, 0, 1) * 255);
      pixels[offset + 1] = Math.round(clamp(g, 0, 1) * 255);
      pixels[offset + 2] = Math.round(clamp(b, 0, 1) * 255);
      pixels[offset + 3] = 255;
    }
    if (onProgress !== undefined && py % 128 === 0) {
      onProgress(py, height);
    }
  }

  onProgress?.(height, height);
  return { pixels, width, height };
}

/**
 * A long, glossy lane finish: narrow boards, dark seams and stretched grain.
 * The texture is sampled by a lit material so point lights slide across the
 * boards as the camera moves.
 */
export function makeWoodTexture(options: WoodTextureOptions = {}): DataTexture {
  const data = woodPixels(options);
  return new DataTexture(data.pixels, data.width, data.height);
}

export interface SignTextureOptions {
  readonly color?: string;
  readonly fontSize?: number;
  readonly width?: number;
  readonly height?: number;
  readonly glow?: number;
  readonly core?: string;
  readonly font?: string;
}

/**
 * Renders neon lettering to a canvas texture. Returns `null` outside a DOM
 * (tests, workers) so callers can fall back to abstract tubes.
 */
export function makeSignTexture(
  text: string,
  options: SignTextureOptions = {},
): Texture | null {
  if (typeof document === "undefined") return null;
  const width = options.width ?? 512;
  const height = options.height ?? 256;
  const color = options.color ?? "#2e7bff";
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (context === null) return null;

  // Opaque plate: the renderer's texture upload does not preserve canvas
  // alpha here, so the sign paints its own dark backing instead of relying on
  // transparency. It reads as a lit number plate in the masking unit.
  context.fillStyle = "#070a13";
  context.fillRect(0, 0, width, height);
  context.strokeStyle = color;
  context.globalAlpha = 0.55;
  context.lineWidth = Math.max(3, height * 0.02);
  context.strokeRect(
    context.lineWidth,
    context.lineWidth,
    width - context.lineWidth * 2,
    height - context.lineWidth * 2,
  );
  context.globalAlpha = 1;

  context.textAlign = "center";
  context.textBaseline = "middle";
  context.font =
    options.font ??
    `900 ${options.fontSize ?? Math.round(height * 0.56)}px Inter, "Segoe UI", Arial, sans-serif`;

  // The lane's plane UVs run mirrored in U, so draw the glyph mirrored to
  // compensate and land it upright on screen.
  context.save();
  context.translate(width, 0);
  context.scale(-1, 1);

  context.shadowColor = color;
  context.shadowBlur = options.glow ?? 34;
  context.lineWidth = Math.max(4, height * 0.035);
  context.strokeStyle = color;
  context.strokeText(text, width / 2, height / 2);

  context.shadowBlur = 12;
  context.fillStyle = color;
  context.fillText(text, width / 2, height / 2);

  // A hot white core makes the tube read as emissive rather than painted.
  context.shadowBlur = 4;
  context.globalAlpha = 0.62;
  context.fillStyle = options.core ?? "#ffffff";
  context.fillText(text, width / 2, height / 2);
  context.restore();
  context.globalAlpha = 1;

  const texture = new Texture(canvas);
  texture.needsUpdate = true;
  return texture;
}
