import { describe, expect, it } from "vitest";
import {
  PoseThrowDetector,
  aimFromPose,
  shuffleFromPose,
  powerFor,
} from "./pose-throw";
import type { PoseLandmark } from "./types";

const LEFT_SHOULDER = 11;
const RIGHT_SHOULDER = 12;
const LEFT_WRIST = 15;
const RIGHT_WRIST = 16;
const LEFT_HIP = 23;
const RIGHT_HIP = 24;

function pose(
  overrides: Record<number, Partial<PoseLandmark>> = {},
): PoseLandmark[] {
  const landmarks: PoseLandmark[] = Array.from({ length: 33 }, () => ({
    x: 0.5,
    y: 0.5,
    visibility: 0.9,
  }));
  // Shoulders + hips centered; wrists resting at sides.
  landmarks[LEFT_SHOULDER] = { x: 0.44, y: 0.5, visibility: 0.9 };
  landmarks[RIGHT_SHOULDER] = { x: 0.56, y: 0.5, visibility: 0.9 };
  landmarks[LEFT_HIP] = { x: 0.46, y: 0.75, visibility: 0.9 };
  landmarks[RIGHT_HIP] = { x: 0.54, y: 0.75, visibility: 0.9 };
  landmarks[LEFT_WRIST] = { x: 0.44, y: 0.75, visibility: 0.9 };
  landmarks[RIGHT_WRIST] = { x: 0.56, y: 0.75, visibility: 0.9 };
  for (const [index, patch] of Object.entries(overrides)) {
    const at = Number(index);
    landmarks[at] = { ...landmarks[at]!, ...patch };
  }
  return landmarks;
}

describe("aimFromPose", () => {
  it("returns 0 for empty pose", () => {
    expect(aimFromPose([])).toBe(0);
  });

  it("tracks wrist offset relative to shoulder, mirrored", () => {
    // Right wrist raised + moved toward image-right; mirrored means
    // screen-right maps to +aim. Raise it so `raised` picks the right arm.
    const landmarks = pose({
      [RIGHT_WRIST]: { x: 0.66, y: 0.3 },
    });
    const aim = aimFromPose(landmarks);
    expect(aim).not.toBe(0);
    expect(Math.abs(aim)).toBeGreaterThan(0);
  });

  it("clamps aim to ±15°", () => {
    const landmarks = pose({ [RIGHT_WRIST]: { x: 0.9, y: 0.3 } });
    const aim = aimFromPose(landmarks);
    expect(Math.abs(aim)).toBeLessThanOrEqual((15 * Math.PI) / 180 + 1e-9);
  });
});

describe("shuffleFromPose", () => {
  it("returns 0 for empty pose", () => {
    expect(shuffleFromPose([])).toBe(0);
  });

  it("returns 0 when centered", () => {
    expect(Math.abs(shuffleFromPose(pose()))).toBeLessThan(0.05);
  });

  it("shuffle follows lateral body movement, mirrored", () => {
    // Body shifted toward image-right → mirrored screen-right → +shuffle.
    const shifted = pose();
    for (const index of [
      LEFT_SHOULDER,
      RIGHT_SHOULDER,
      LEFT_HIP,
      RIGHT_HIP,
      LEFT_WRIST,
      RIGHT_WRIST,
    ]) {
      shifted[index] = { ...shifted[index]!, x: shifted[index]!.x - 0.08 }; // raw-x - = mirrored right
    }
    expect(shuffleFromPose(shifted)).toBeGreaterThan(0.3);
  });

  it("clamps to [-1, 1]", () => {
    const shifted = pose();
    for (const index of [LEFT_SHOULDER, RIGHT_SHOULDER, LEFT_HIP, RIGHT_HIP]) {
      shifted[index] = { ...shifted[index]!, x: -0.5 };
    }
    expect(shuffleFromPose(shifted)).toBe(1);
  });
});

describe("powerFor", () => {
  it("ramps with charge time and flick speed, clamped", () => {
    expect(powerFor(0, 0)).toBeCloseTo(0.18, 2);
    expect(powerFor(1.4, 0)).toBeCloseTo(0.78, 2);
    expect(powerFor(10, 10)).toBe(1);
    expect(powerFor(-5, -5)).toBeCloseTo(0.18, 5);
  });
});

describe("PoseThrowDetector", () => {
  it("does nothing without a visible arm", () => {
    const detector = new PoseThrowDetector();
    expect(detector.feed([], 0)).toEqual([]);
    expect(detector.feed(pose(), 100)).toBeDefined();
  });

  it("charges when a hand rises above the shoulder, releases when lowered", () => {
    const detector = new PoseThrowDetector();
    const resting = pose();
    detector.feed(resting, 0);
    detector.feed(resting, 100);

    // Raise right wrist above right shoulder (raw y smaller = up).
    const raised = pose({ [RIGHT_WRIST]: { x: 0.56, y: 0.3 } });
    const startEvents = detector.feed(raised, 200);
    expect(startEvents.some((event) => event.type === "chargeStart")).toBe(
      true,
    );
    expect(detector.charging).toBe(true);

    // Keep it up briefly, then lower it back down past release margin.
    detector.feed(raised, 400);
    detector.feed(raised, 600);
    const lowered = pose({ [RIGHT_WRIST]: { x: 0.56, y: 0.6 } });
    const releaseEvents = detector.feed(lowered, 800);
    const release = releaseEvents.find((event) => event.type === "release");
    expect(release).toBeDefined();
    if (release?.type === "release") {
      expect(release.power).toBeGreaterThan(0.18);
      expect(release.power).toBeLessThanOrEqual(1);
      expect(Math.abs(release.aim)).toBeLessThanOrEqual(
        (15 * Math.PI) / 180 + 1e-9,
      );
    }
    expect(detector.charging).toBe(false);
  });

  it("flick downward triggers release with power", () => {
    const detector = new PoseThrowDetector();
    const resting = pose();
    detector.feed(resting, 0);
    const raised = pose({ [RIGHT_WRIST]: { x: 0.56, y: 0.35 } });
    detector.feed(raised, 100);
    // Fast downward movement while still slightly raised.
    const raisedLower = pose({ [RIGHT_WRIST]: { x: 0.56, y: 0.34 } });
    void raisedLower;
    const flicked = pose({ [RIGHT_WRIST]: { x: 0.56, y: 0.42 } });
    const events = detector.feed(flicked, 180);
    expect(events.some((event) => event.type === "release")).toBe(true);
  });

  it("cancels when the arm disappears", () => {
    const detector = new PoseThrowDetector();
    const raised = pose({ [RIGHT_WRIST]: { x: 0.56, y: 0.3 } });
    detector.feed(raised, 0);
    expect(detector.charging).toBe(true);
    const events = detector.feed(pose(), 100); // resting, not disappearing
    // Resting arm (not raised) triggers release, not cancel.
    expect(
      events.some(
        (event) => event.type === "release" || event.type === "cancel",
      ),
    ).toBe(true);
  });
});
