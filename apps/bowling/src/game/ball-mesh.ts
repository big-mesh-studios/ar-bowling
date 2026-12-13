/**
 * Bowling-ball render geometry + material.
 *
 * Geometry: a sphere with three drilled finger holes (two fingers + thumb),
 * cut with rmsl-bvh-csg. The physics body stays a perfect sphere; the holes
 * are a rendering flourish. Holes are blind cylinders drilled radially inward
 * on the `+X` side, in a small triangle.
 *
 * Material: `MeshStandardMaterial` whose albedo samples a procedurally
 * rendered perlin swirl texture, tinted per player.
 */

import {
  BufferGeometry,
  CylinderGeometry,
  MeshStandardMaterial,
  SphereGeometry,
} from "@random-mesh/rmsl/scene";
import { DataTexture } from "@random-mesh/rmsl/scene";
import { Brush, Evaluator, SUBTRACTION } from "@random-mesh/rmsl-bvh-csg";
import { texture, uv, vec3 } from "@random-mesh/rmsl";
import { swirlyPixels } from "@ar-bowling/geometry";
import { Quaternion, Vector3D } from "./rig/math";
import type { TextureData } from "./asset-protocol";

export const BALL_RENDER_RADIUS = 0.109;

interface HoleSpec {
  /** Offsets in the tangent plane at the `+X` pole, in meters. */
  readonly offsetY: number;
  readonly offsetZ: number;
  readonly radius: number;
  readonly depth: number;
}

const FINGER_HOLES: readonly HoleSpec[] = [
  { offsetY: 0.022, offsetZ: -0.018, radius: 0.0095, depth: 0.055 },
  { offsetY: 0.022, offsetZ: 0.018, radius: 0.0095, depth: 0.055 },
  { offsetY: -0.03, offsetZ: 0.0, radius: 0.0115, depth: 0.07 }, // thumb
];

const v3 = Vector3D.create;

function normalize(v: { x: number; y: number; z: number }): Vector3D {
  const length = Math.hypot(v.x, v.y, v.z) || 1;
  return v3(v.x / length, v.y / length, v.z / length);
}

function holeBrush(spec: HoleSpec, ballRadius: number): Brush {
  // Surface point on the `+X` side, offset in the tangent plane.
  const raw = v3(ballRadius, spec.offsetY, spec.offsetZ);
  const direction = normalize(raw);
  const pSurface = v3(
    direction.x * ballRadius,
    direction.y * ballRadius,
    direction.z * ballRadius,
  );
  // Drill radially inward.
  const inward = v3(-direction.x, -direction.y, -direction.z);
  const overshoot = 0.01;
  const length = spec.depth + overshoot;
  const centreScale = (spec.depth - overshoot) / 2;
  const centre = v3(
    pSurface.x + inward.x * centreScale,
    pSurface.y + inward.y * centreScale,
    pSurface.z + inward.z * centreScale,
  );

  const brush = new Brush(
    new CylinderGeometry(spec.radius, spec.radius, length, 24),
  );
  brush.position.set(centre.x, centre.y, centre.z);
  const q = Quaternion.fromUnitVectors(v3(0, 1, 0), inward);
  brush.quaternion.set(q.x, q.y, q.z, q.w);
  brush.updateMatrixWorld(true);
  return brush;
}

export function ballWithFingerHoles(
  ballRadius = BALL_RENDER_RADIUS,
): BufferGeometry {
  const evaluator = new Evaluator();
  const ballBrush = new Brush(new SphereGeometry(ballRadius, 48, 32));
  const holeBrushes = FINGER_HOLES.map((spec) => holeBrush(spec, ballRadius));

  ballBrush.updateMatrixWorld(true);
  let result: Brush = ballBrush;
  for (const hole of holeBrushes) {
    result = evaluator.evaluate(result, hole, SUBTRACTION) as Brush;
  }
  return result.geometry;
}

/** Swirly procedural texture shared by all balls; tinted per material. */
export const SWIRL_OPTIONS = {
  width: 256,
  height: 128,
  seed: 2026,
  hue: 215,
  swirlStrength: 30,
  scale: 3.4,
  sparkle: 0.4,
} as const;

let sharedSwirlTexture: DataTexture | undefined;

export function swirlTexture(): DataTexture {
  if (sharedSwirlTexture === undefined) {
    const pixels = swirlyPixels(SWIRL_OPTIONS);
    sharedSwirlTexture = new DataTexture(
      pixels,
      SWIRL_OPTIONS.width,
      SWIRL_OPTIONS.height,
    );
  }
  return sharedSwirlTexture;
}

/** The swirl pixels alone, for the asset worker. */
export function swirlPixels(): TextureData {
  return {
    pixels: swirlyPixels(SWIRL_OPTIONS),
    width: SWIRL_OPTIONS.width,
    height: SWIRL_OPTIONS.height,
  };
}

/** Swirly, lit per-player ball material. `tint` multiplies the swirl. */
export function ballMaterial(
  tint: number | string,
  swirl: DataTexture = swirlTexture(),
): MeshStandardMaterial {
  const material = new MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.32,
    metalness: 0.18,
  });
  // Replace albedo with sampled swirl, tinted per player.
  const [tr, tg, tb] = parseColor(tint);
  material.colorNode = (b) =>
    texture(
      b.sampler("ballSwirl", () => swirl),
      uv(),
    ).xyz.mul(vec3(tr, tg, tb));
  return material;
}

function parseColor(tint: number | string): [number, number, number] {
  if (typeof tint === "number") {
    return [
      ((tint >> 16) & 255) / 255,
      ((tint >> 8) & 255) / 255,
      (tint & 255) / 255,
    ];
  }
  const hex = tint.replace("#", "");
  if (hex.length === 6) {
    const value = Number.parseInt(hex, 16);
    return parseColor(value);
  }
  return [1, 1, 1];
}
