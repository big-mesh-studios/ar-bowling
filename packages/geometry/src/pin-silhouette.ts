/**
 * Bowling-pin silhouette.
 *
 * A real pin's profile, half shown, is revolved around its vertical axis.
 * The silhouette is a smooth cubic spline through measured control points
 * (flared base, full belly, long taper to a narrow neck, bulbous head and
 * domed crown), then sampled at even heights and revolved 360° by the lathe.
 *
 * The old disc-union helpers are kept for callers that want to define a
 * silhouette from circles; the pin itself now uses the spline profile so the
 * neck and crown keep their crisp, unmistakable pin shape.
 */

import { sdfDiscUnion2d, type SilhouetteCircle } from "./smin";

export const PIN_HEIGHT = 0.381;

/**
 * Control points for half of a ten-pin, in metres: height above the base and
 * radius from the vertical axis. Values follow a regulation pin: 15″ tall,
 * 4.75″ maximum diameter just above the base, a narrow neck at roughly 9″,
 * and a 3″ head near 12″.
 */
export interface PinProfileControlPoint {
  /** Height above the base. */
  readonly y: number;
  /** Radius at that height. */
  readonly radius: number;
}

export const PIN_PROFILE_CONTROL_POINTS: readonly PinProfileControlPoint[] = [
  { y: 0.0, radius: 0.0315 }, // flat base
  { y: 0.004, radius: 0.0355 }, // soft base fillet
  { y: 0.014, radius: 0.0455 },
  { y: 0.032, radius: 0.0535 },
  { y: 0.058, radius: 0.059 },
  { y: 0.088, radius: 0.0605 }, // widest belly (~4.75″ across)
  { y: 0.118, radius: 0.0602 },
  { y: 0.148, radius: 0.0572 },
  { y: 0.176, radius: 0.0518 },
  { y: 0.2, radius: 0.0452 },
  { y: 0.218, radius: 0.0378 },
  { y: 0.232, radius: 0.0322 },
  { y: 0.243, radius: 0.0298 }, // narrow neck (~2.35″ across)
  { y: 0.254, radius: 0.0312 },
  { y: 0.267, radius: 0.0352 },
  { y: 0.28, radius: 0.0388 },
  { y: 0.296, radius: 0.0406 }, // head (~3.2″ across)
  { y: 0.31, radius: 0.0402 },
  { y: 0.324, radius: 0.0382 },
  { y: 0.338, radius: 0.035 },
  { y: 0.351, radius: 0.0304 },
  { y: 0.361, radius: 0.0251 },
  { y: 0.37, radius: 0.018 },
  { y: 0.377, radius: 0.0095 },
  { y: PIN_HEIGHT, radius: 0 }, // domed crown
];

/**
 * Discs whose soft union can shape a pin as an alternative silhouette. Kept
 * for the generic SDF helpers and for tests/callers that prefer discs.
 */
export const PIN_SILHOUETTE_CIRCLES: readonly SilhouetteCircle[] = [
  { centerY: 0.0, radius: 0.032 },
  { centerY: 0.02, radius: 0.051 },
  { centerY: 0.06, radius: 0.059 },
  { centerY: 0.1, radius: 0.06 },
  { centerY: 0.145, radius: 0.057 },
  { centerY: 0.19, radius: 0.047 },
  { centerY: 0.225, radius: 0.034 },
  { centerY: 0.245, radius: 0.032 },
  { centerY: 0.28, radius: 0.039 },
  { centerY: 0.31, radius: 0.04 },
  { centerY: 0.34, radius: 0.034 },
  { centerY: 0.365, radius: 0.021 },
  { centerY: 0.381, radius: 0.006 },
];

/** Blend radius for the soft union, in metres. */
export const PIN_BLEND_K = 0.008;

/** Vertical samples across the pin. */
export const PIN_PROFILE_SAMPLES = 64;

/** Radial segments when revolving. */
export const PIN_RADIAL_SEGMENTS = 48;

export interface SilhouetteProfilePoint {
  readonly y: number;
  readonly radius: number;
}

/**
 * Finds the silhouette boundary radius at height `y` for a disc union: the
 * largest `x ≥ 0` solving `sdfDiscUnion2d(x, y, …) = 0`, or 0 where the axis
 * at `y` is not inside the shape. Bisection over `[0, hi]`, expanding `hi` if
 * needed.
 */
export function silhouetteRadiusAt(
  y: number,
  circles: readonly SilhouetteCircle[] = PIN_SILHOUETTE_CIRCLES,
  k: number = PIN_BLEND_K,
  tolerance = 1e-5,
  maxIterations = 40,
): number {
  const inside = (x: number): boolean => sdfDiscUnion2d(x, y, circles, k) < 0;

  if (!inside(0)) return 0;

  let lo = 0;
  let hi = 0.02;
  let expand = 0;
  while (!(sdfDiscUnion2d(hi, y, circles, k) >= 0) && expand < 24) {
    hi *= 1.6;
    expand += 1;
    if (hi < 0.001) hi = 0.001;
  }
  if (sdfDiscUnion2d(hi, y, circles, k) < 0) return hi; // degenerate

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    const mid = (lo + hi) / 2;
    if (hi - lo < tolerance) break;
    if (inside(mid)) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Catmull–Rom interpolation of one coordinate. */
function catmullRom(
  p0: number,
  p1: number,
  p2: number,
  p3: number,
  t: number,
): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/**
 * Radius on the spline at height `y`. Outside the control points the profile
 * returns 0, which closes the crown and keeps the mesh watertight.
 */
export function pinRadiusAt(
  y: number,
  controlPoints: readonly PinProfileControlPoint[] = PIN_PROFILE_CONTROL_POINTS,
): number {
  if (controlPoints.length < 2) return 0;
  const first = controlPoints[0]!;
  const last = controlPoints[controlPoints.length - 1]!;
  if (y < first.y || y > last.y) return 0;

  let index = 0;
  while (
    index < controlPoints.length - 2 &&
    y > controlPoints[index + 1]!.y
  ) {
    index += 1;
  }
  const p1 = controlPoints[index]!;
  const p2 = controlPoints[index + 1]!;
  const p0 = controlPoints[Math.max(0, index - 1)]!;
  const p3 = controlPoints[Math.min(controlPoints.length - 1, index + 2)]!;
  const span = p2.y - p1.y || 1e-9;
  const t = (y - p1.y) / span;
  const radius = catmullRom(p0.radius, p1.radius, p2.radius, p3.radius, t);
  return Math.max(0, radius);
}

/**
 * Sample the pin silhouette at evenly spaced heights 0…height. A control
 * point at exactly 0 or `height` pins the flat base and the domed crown.
 */
export function samplePinProfile(
  height: number = PIN_HEIGHT,
  samples: number = PIN_PROFILE_SAMPLES,
  controlPoints: readonly PinProfileControlPoint[] = PIN_PROFILE_CONTROL_POINTS,
): SilhouetteProfilePoint[] {
  const profile: SilhouetteProfilePoint[] = [];
  const count = Math.max(2, Math.floor(samples));
  for (let index = 0; index < count; index++) {
    const y = (height * index) / (count - 1);
    profile.push({ y, radius: pinRadiusAt(y, controlPoints) });
  }
  // Guarantee the flat base and a closed crown even if the control points
  // were replaced by a caller.
  const first = profile[0]!;
  if (first.radius < 0.001) {
    profile[0] = { y: first.y, radius: pinRadiusAt(0.001, controlPoints) };
  }
  profile[profile.length - 1] = {
    y: profile[profile.length - 1]!.y,
    radius: 0,
  };
  return profile;
}
