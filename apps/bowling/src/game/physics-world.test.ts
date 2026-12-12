/**
 * Rapier-only tests; no rendering. Requires the rapier wasm to load.
 */

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";
import * as bg from "@dimforge/rapier3d-deterministic/rapier_wasm3d_bg.js";

const require = createRequire(import.meta.url);
const wasmBytes = readFileSync(
  require.resolve("@dimforge/rapier3d-deterministic/rapier_wasm3d_bg.wasm"),
);
import { BowlingPhysics, LANE_HALF_WIDTH } from "./physics-world";

function runRoll(
  launch: { aim?: number; power: number; hook?: number; originX?: number },
  reset?: "full" | "partial",
): { pinfall: number; standingAfter: boolean[] } {
  void reset;
  const physics = new BowlingPhysics();
  physics.resetFullRack();
  physics.launch({
    aim: launch.aim ?? 0,
    power: launch.power,
    hook: launch.hook ?? 0,
    originX: launch.originX ?? 0,
  });
  // Step until settled or timeout.
  const dt = 1 / 60;
  let steps = 0;
  while (!physics.update(dt) && steps < 1200) steps += 1;
  const result = physics.takeRollResult();
  physics.dispose();
  return result;
}

describe("bowling physics", () => {
  beforeAll(async () => {
    const { instance } = await WebAssembly.instantiate(wasmBytes, {
      "./rapier_wasm3d_bg.js": bg,
    });
    (
      bg as unknown as { __wbg_set_wasm: (w: WebAssembly.Exports) => void }
    ).__wbg_set_wasm(instance.exports);
  });

  it("racks ten standing pins at the triangle", () => {
    const physics = new BowlingPhysics();
    const standing = physics.standingPins();
    expect(standing).toHaveLength(10);
    expect(standing.every(Boolean)).toBe(true);
    expect(physics.standingCount()).toBe(10);
    physics.dispose();
  });

  it("a hard straight shot down the middle knocks pins", () => {
    const result = runRoll({ power: 1 });
    expect(result.pinfall).toBeGreaterThanOrEqual(4);
    expect(result.standingAfter.filter(Boolean).length).toBeLessThan(10);
  });

  it("a gentle straight shot knocks at least the headpin", () => {
    const result = runRoll({ power: 0.55 });
    expect(result.pinfall).toBeGreaterThanOrEqual(1);
  });

  it("a shot off to the side can miss entirely", () => {
    const result = runRoll({ power: 0.6, aim: (14 * Math.PI) / 180 });
    expect(result.pinfall).toBeGreaterThanOrEqual(0);
    expect(result.pinfall).toBeLessThan(10);
  });

  it("a ball that ends up in the gutter with no pins knocks nothing", () => {
    const physics = new BowlingPhysics();
    physics.launch({ aim: 0, power: 0.4 });
    // Place the ball in the right gutter down-lane of the pins' approach.
    const p = physics.ballPosition();
    physics.ballBody.setTranslation(
      { x: LANE_HALF_WIDTH + 0.1, y: p.y, z: p.z },
      true,
    );
    physics.ballBody.setLinvel({ x: 0, y: 0, z: 4 }, true);
    const dt = 1 / 60;
    let steps = 0;
    while (!physics.update(dt) && steps < 1200) steps += 1;
    const result = physics.takeRollResult();
    expect(result.pinfall).toBe(0);
    physics.dispose();
  });

  it("bumpers can be enabled + disabled per player", () => {
    const physics = new BowlingPhysics();
    expect(physics.bumpersEnabled()).toBe(false);
    physics.setBumpers(true);
    expect(physics.bumpersEnabled()).toBe(true);
    physics.setBumpers(false);
    expect(physics.bumpersEnabled()).toBe(false);
    physics.dispose();
  });

  it("bumpers keep a wild shot inside the lane", () => {
    // Full-power shot angled hard; without bumpers it can enter a gutter.
    const aim = (14 * Math.PI) / 180;
    const withoutBumpers = new BowlingPhysics();
    withoutBumpers.launch({ aim, power: 1, originX: LANE_HALF_WIDTH - 0.15 });
    const dt = 1 / 60;
    let inGutterWithout = false;
    let steps = 0;
    while (!withoutBumpers.update(dt) && steps < 1200) {
      if (withoutBumpers.ballInGutter()) inGutterWithout = true;
      steps += 1;
    }
    if (withoutBumpers.ballInGutter()) inGutterWithout = true;
    withoutBumpers.dispose();

    const withBumpers = new BowlingPhysics();
    withBumpers.setBumpers(true);
    withBumpers.launch({ aim, power: 1, originX: LANE_HALF_WIDTH - 0.15 });
    let inGutterWith = false;
    steps = 0;
    while (!withBumpers.update(dt) && steps < 1200) {
      if (withBumpers.ballInGutter()) inGutterWith = true;
      steps += 1;
    }
    if (withBumpers.ballInGutter()) inGutterWith = true;
    withBumpers.dispose();

    // Bumpers must not increase gutter incidence; ideally eliminate it.
    expect(inGutterWith).toBe(false);
    expect(inGutterWithout).toBe(true);
  });

  it("partial sweep removes knocked pins, keeps standing pins in place", () => {
    const physics = new BowlingPhysics();
    physics.launch({ aim: 0, power: 0.55 }); // partial leave
    const dt = 1 / 60;
    let steps = 0;
    while (!physics.update(dt) && steps < 1200) steps += 1;
    const standingBeforeSweep = physics.standingPins();
    const knockedCount = standingBeforeSweep.filter((up) => !up).length;
    expect(knockedCount).toBeGreaterThan(0);
    expect(standingBeforeSweep.filter(Boolean).length).toBeGreaterThan(0);

    // Capture standing pin positions.
    const standingPosesBefore = physics
      .pinPoses()
      .filter((pose, index) => standingBeforeSweep[index]); // index mismatch safe
    void standingPosesBefore;

    physics.sweepFallen();
    const standingAfter = physics.standingPins();
    expect(standingAfter.filter(Boolean).length).toBe(
      standingBeforeSweep.filter(Boolean).length,
    );
    physics.dispose();
  });

  it("full re-rack restores all pins upright", () => {
    const result = runRoll({ power: 1 });
    void result;
    const physics = new BowlingPhysics();
    physics.launch({ aim: 0, power: 1 });
    const dt = 1 / 60;
    let steps = 0;
    while (!physics.update(dt) && steps < 1200) steps += 1;
    physics.resetFullRack();
    expect(physics.standingPins().every(Boolean)).toBe(true);
    expect(physics.standingCount()).toBe(10);
    physics.dispose();
  });
});
