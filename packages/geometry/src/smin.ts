/**
 * Soft-min blending for 2D silhouette construction.
 *
 * `smin` is Inigo Quilez's quadratic smooth minimum: like `Math.min`, but
 * where two shapes meet it rounds the seam with radius `k`. `sminUnion`
 * folds a list of scalar distances. `sdfDiscUnion2d` evaluates a point
 * against a set of discs on the vertical axis, softly blended, and returns
 * the signed distance (negative inside, positive outside).
 */

export const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Quadratic smooth minimum. `k <= 0` falls back to hard `min`. */
export function smin(a: number, b: number, k: number): number {
  if (!(k > 0)) return Math.min(a, b);
  if (!Number.isFinite(a)) return b;
  if (!Number.isFinite(b)) return a;
  const h = clamp(0.5 + (0.5 * (b - a)) / k, 0, 1);
  return mix(b, a, h) - k * h * (1 - h);
}

/** Fold `smin` across a list of distances. */
export function sminUnion(distances: readonly number[], k: number): number {
  let result = Number.POSITIVE_INFINITY;
  for (const distance of distances) result = smin(result, distance, k);
  return result;
}

/** A disc in the half-plane silhouette; its center lies on the axis. */
export interface SilhouetteCircle {
  /** Height of the disc center along the vertical axis. */
  readonly centerY: number;
  /** Disc radius. */
  readonly radius: number;
}

/**
 * Signed distance at `(x, y)` to the soft union of discs centered on the
 * vertical axis. `x` is the horizontal distance from the axis.
 */
export function sdfDiscUnion2d(
  x: number,
  y: number,
  circles: readonly SilhouetteCircle[],
  k: number,
): number {
  const distances: number[] = [];
  for (const circle of circles) {
    const dx = x;
    const dy = y - circle.centerY;
    distances.push(Math.hypot(dx, dy) - circle.radius);
  }
  return sminUnion(distances, k);
}
