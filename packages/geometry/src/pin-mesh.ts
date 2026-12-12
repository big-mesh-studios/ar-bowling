/** Build the revolved bowling-pin mesh. */

import {
  PIN_HEIGHT,
  PIN_RADIAL_SEGMENTS,
  samplePinProfile,
} from "./pin-silhouette";
import { revolveProfile, type RevolvedMeshData } from "./lathe";

export function pinMesh(
  radialSegments: number = PIN_RADIAL_SEGMENTS,
  profileSamples?: number,
): RevolvedMeshData {
  const profile = samplePinProfile(PIN_HEIGHT, profileSamples).map((point) => ({
    y: point.y,
    radius: point.radius,
  }));
  return revolveProfile(profile, radialSegments, true, true);
}

/** All mesh vertices, for e.g. Rapier `convexHull`. */
export function pinHullPoints(
  mesh: RevolvedMeshData = pinMesh(),
): Float32Array {
  return mesh.positions;
}
