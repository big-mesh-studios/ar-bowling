/**
 * Rapier-only physics tests; no rendering. The wasm glue is instantiated
 * manually so the tests don't depend on the browser/Vite wasm loader.
 *
 * These tests step the world a fixed number of times and assert only on
 * generous bounds, so they are deterministic across machines and CI runners.
 */

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";
import * as bg from "@dimforge/rapier3d-deterministic/rapier_wasm3d_bg.js";

const require = createRequire(import.meta.url);
const wasmBytes = readFileSync(
  require.resolve("@dimforge/rapier3d-deterministic/rapier_wasm3d_bg.wasm"),
);

import {
  BALL_START_Y,
  BowlingPhysics,
  FIXED_DT,
  LANE_HALF_WIDTH,
  PIN_ANGULAR_DAMPING,
  PIN_LINEAR_DAMPING,
} from "./physics-world";

function tiltDegrees(q: {
  x: number;
  y: number;
  z: number;
  w: number;
}): number {
  const upY = 1 - 2 * (q.x * q.x + q.z * q.z);
  return (Math.acos(Math.max(-1, Math.min(1, upY))) * 180) / Math.PI;
}

function speed(v: { x: number; y: number; z: number }): number {
  return Math.hypot(v.x, v.y, v.z);
}

beforeAll(async () => {
  const { instance } = await WebAssembly.instantiate(wasmBytes, {
    "./rapier_wasm3d_bg.js": bg,
  } as unknown as WebAssembly.Imports);
  (
    bg as unknown as { __wbg_set_wasm: (w: WebAssembly.Exports) => void }
  ).__wbg_set_wasm(instance.exports);
});

describe("pin damping", () => {
  it("configures linear and angular damping on every pin", () => {
    const physics = new BowlingPhysics();
    for (const pin of physics.pins) {
      expect(pin.body.linearDamping()).toBeCloseTo(PIN_LINEAR_DAMPING, 5);
      expect(pin.body.angularDamping()).toBeCloseTo(PIN_ANGULAR_DAMPING, 5);
    }
    physics.dispose();
  });

  it("pins left alone settle upright and asleep", () => {
    const physics = new BowlingPhysics();
    for (let step = 0; step < 480; step++) physics.world.step();

    for (const pin of physics.pins) {
      expect(pin.body.isSleeping()).toBe(true);
      expect(tiltDegrees(pin.body.rotation())).toBeLessThan(0.5);
      expect(speed(pin.body.linvel())).toBeLessThan(0.01);
      expect(speed(pin.body.angvel())).toBeLessThan(0.01);
    }
    expect(physics.standingCount()).toBe(10);
    physics.dispose();
  });

  it("a rocked pin settles back upright instead of wobbling", () => {
    const physics = new BowlingPhysics();
    const pin = physics.pins[0]!;
    // A lateral tap at the top of the pin produces this much spin.
    pin.body.setAngvel({ x: 2, y: 0, z: 0 }, true);

    let maxTilt = 0;
    for (let step = 0; step < 480; step++) {
      physics.world.step();
      maxTilt = Math.max(maxTilt, tiltDegrees(pin.body.rotation()));
    }

    // It really did rock, then the damping stopped it.
    expect(maxTilt).toBeGreaterThan(1);
    expect(tiltDegrees(pin.body.rotation())).toBeLessThan(0.25);
    expect(speed(pin.body.linvel())).toBeLessThan(0.01);
    expect(speed(pin.body.angvel())).toBeLessThan(0.02);
    expect(pin.body.isSleeping()).toBe(true);
    expect(physics.standingPins()[0]).toBe(true);
    physics.dispose();
  });
});

describe("bumper bounce", () => {
  it("deflects the ball back onto the lane instead of sticking", () => {
    const physics = new BowlingPhysics();
    physics.setBumpers(true);
    physics.ballBody.setTranslation({ x: 0.25, y: BALL_START_Y, z: -6 }, true);
    physics.ballBody.setLinvel({ x: 2.5, y: 0, z: -1 }, true);
    physics.ballBody.setAngvel({ x: 0, y: 0, z: 0 }, true);

    let minVx = Infinity;
    let maxX = 0;
    for (let step = 0; step < 480; step++) {
      physics.world.step();
      minVx = Math.min(minVx, physics.ballVelocity().x);
      maxX = Math.max(maxX, physics.ballPosition().x);
    }

    // Sideways velocity reverses and the ball travels back toward the lane.
    expect(minVx).toBeLessThan(-0.5);
    expect(maxX).toBeLessThan(LANE_HALF_WIDTH);
    expect(physics.ballPosition().x).toBeLessThan(0.3);
    physics.dispose();
  });

  it("does not build a runaway hook force against a bumper", () => {
    const physics = new BowlingPhysics();
    physics.setBumpers(true);
    physics.launch({ aim: 0, power: 0.9, hook: 1 });

    let maxSpeed = 0;
    let maxX = 0;
    for (let step = 0; step < 240; step++) {
      physics.update(FIXED_DT);
      maxSpeed = Math.max(maxSpeed, physics.ballSpeed());
      maxX = Math.max(maxX, Math.abs(physics.ballPosition().x));
    }

    // Rapier's addForce persists between steps; this guards against the hook
    // force accumulating into an enormous lateral velocity.
    expect(maxSpeed).toBeLessThan(15);
    expect(maxX).toBeLessThan(1);
    expect(physics.ballInGutter()).toBe(false);
    physics.dispose();
  });

  it("ends a roll once the ball is out of play, not at the timeout", () => {
    const physics = new BowlingPhysics();
    physics.launch({ aim: 0, power: 1 });

    let settled = false;
    for (let step = 0; step < 600 && !settled; step++) {
      settled = physics.update(1 / 60);
    }

    expect(settled).toBe(true);
    expect(physics.lastSettleReason).not.toBe("timedOut");
    expect(physics.lastRollTime).toBeLessThan(11);
    physics.dispose();
  });
});
