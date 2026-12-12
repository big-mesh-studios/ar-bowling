// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  FULL_CHARGE_MS,
  MAX_AIM_ERROR_DEGREES,
  MIN_MANUAL_POWER,
  OVERCHARGE_MS,
  manualAimErrorFor,
  manualOverchargeFor,
  manualPowerFor,
} from "./manual-power";

describe("manual swing power", () => {
  it("starts at the minimum and fills to full power over the hold", () => {
    expect(manualPowerFor(0)).toBe(MIN_MANUAL_POWER);
    expect(manualPowerFor(FULL_CHARGE_MS / 2)).toBeCloseTo(
      (MIN_MANUAL_POWER + 1) / 2,
      12,
    );
    expect(manualPowerFor(FULL_CHARGE_MS)).toBe(1);
    expect(manualPowerFor(FULL_CHARGE_MS * 5)).toBe(1);
  });

  it("only starts overcharging after the bar is full", () => {
    expect(manualOverchargeFor(FULL_CHARGE_MS)).toBe(0);
    expect(manualOverchargeFor(FULL_CHARGE_MS + OVERCHARGE_MS / 2)).toBeCloseTo(
      0.5,
      12,
    );
    expect(manualOverchargeFor(FULL_CHARGE_MS + OVERCHARGE_MS * 4)).toBe(1);
  });

  it("adds a random directional error that grows with overcharge", () => {
    const maxError = (MAX_AIM_ERROR_DEGREES * Math.PI) / 180;
    expect(manualAimErrorFor(FULL_CHARGE_MS, 1)).toBe(0);
    expect(manualAimErrorFor(FULL_CHARGE_MS + OVERCHARGE_MS, 1)).toBeCloseTo(
      maxError,
      12,
    );
    expect(manualAimErrorFor(FULL_CHARGE_MS + OVERCHARGE_MS, 0)).toBeCloseTo(
      -maxError,
      12,
    );
    expect(
      Math.abs(manualAimErrorFor(FULL_CHARGE_MS + OVERCHARGE_MS / 2, 0.75)),
    ).toBeCloseTo(maxError / 4, 12);
  });
});
