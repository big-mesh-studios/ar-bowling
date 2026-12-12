/** Hold-to-charge power and overcharge aim error for the no-camera swing. */

export const MIN_MANUAL_POWER = 0.15;
/** How long the bar takes to fill from the minimum to a full-power swing. */
export const FULL_CHARGE_MS = 1400;
/** Holding beyond full power for this long reaches the maximum aim error. */
export const OVERCHARGE_MS = 900;
export const MAX_AIM_ERROR_DEGREES = 12;

const RADIANS_PER_DEGREE = Math.PI / 180;

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

/** Maps how long the swing control has been held to a 0.15…1 shot power. */
export const manualPowerFor = (heldMs: number): number => {
  if (!Number.isFinite(heldMs) || heldMs <= 0) return MIN_MANUAL_POWER;
  const charge = clamp(heldMs / FULL_CHARGE_MS, 0, 1);
  return MIN_MANUAL_POWER + (1 - MIN_MANUAL_POWER) * charge;
};

/** 0 up to full power, then 0…1 over the following {@link OVERCHARGE_MS}. */
export const manualOverchargeFor = (heldMs: number): number => {
  if (!Number.isFinite(heldMs)) return 0;
  return clamp((heldMs - FULL_CHARGE_MS) / OVERCHARGE_MS, 0, 1);
};

/**
 * Directional error for a shot held past full power. `jitter` is a 0…1 random
 * value so tests can pick the side and magnitude without touching `Math.random`.
 */
export const manualAimErrorFor = (
  heldMs: number,
  jitter = Math.random(),
): number => {
  const overcharge = manualOverchargeFor(heldMs);
  if (overcharge <= 0) return 0;
  const signed = clamp(jitter, 0, 1) * 2 - 1;
  return signed * overcharge * MAX_AIM_ERROR_DEGREES * RADIANS_PER_DEGREE;
};
