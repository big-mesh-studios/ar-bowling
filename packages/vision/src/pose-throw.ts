/**
 * Webcam pose → bowling throw.
 *
 * MediaPipe reports 33 body landmarks; this maps one raised-arm gesture to
 * the same `aim + power + hook` a keyboard or pointer throw would produce.
 *
 * Gesture (either arm works; the raised one wins):
 *   1. Raise a hand above the matching shoulder → start charging.
 *   2. Lower it (or flick it downward) → release; power comes from how long
 *      it was raised plus downward speed, clamped 0…1; a little horizontal
 *      flick adds hook (lateral curve).
 *
 * Aim while idle or charging tracks which way the raised/extended hand sits
 * relative to the shoulder, mirrored so moving right on screen aims right.
 */

import {
  LEFT_HIP,
  LEFT_SHOULDER,
  LEFT_WRIST,
  RIGHT_HIP,
  RIGHT_SHOULDER,
  RIGHT_WRIST,
  type PoseLandmark,
} from "./types";

export const AIM_LIMIT_RAD = (15 * Math.PI) / 180; // ±15°
export const CHARGE_FULL_SECONDS = 1.4;
export const RAISE_MARGIN = 0.06; // normalized image units above shoulder
export const RELEASE_MARGIN = 0.02;
export const DOWN_SPEED_TRIGGER = 0.7; // normalized units per second
export const AIM_TRAVEL = 0.22; // normalized shoulder→wrist x for full aim

export type PoseThrowEvent =
  | { readonly type: "chargeStart"; readonly aim: number }
  | { readonly type: "aim"; readonly aim: number }
  | {
      readonly type: "release";
      readonly power: number;
      readonly aim: number;
      readonly hook: number;
    }
  | { readonly type: "cancel" };

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

const confidence = (landmark: PoseLandmark | undefined): number =>
  clamp(Math.min(landmark?.visibility ?? 1, landmark?.presence ?? 1), 0, 1);

const usable = (landmark: PoseLandmark | undefined, min = 0.3): boolean =>
  landmark !== undefined &&
  Number.isFinite(landmark.x) &&
  Number.isFinite(landmark.y) &&
  confidence(landmark) >= min;

interface ArmSample {
  readonly wrist: PoseLandmark;
  readonly shoulder: PoseLandmark;
  /** Mirrored horizontal offset wrist−shoulder, normalized. */
  readonly offsetX: number;
  readonly raised: boolean;
}

function readArm(
  landmarks: readonly PoseLandmark[],
  wristIndex: number,
  shoulderIndex: number,
): ArmSample | undefined {
  const wrist = landmarks[wristIndex];
  const shoulder = landmarks[shoulderIndex];
  if (!usable(wrist) || !usable(shoulder, 0.2)) return undefined;
  const wristMx = 1 - wrist!.x; // mirror camera
  const shoulderMx = 1 - shoulder!.x;
  return {
    wrist: wrist!,
    shoulder: shoulder!,
    offsetX: wristMx - shoulderMx,
    raised: wrist!.y < shoulder!.y - RAISE_MARGIN,
  };
}

/**
 * Normalized -1…1 lateral shuffle from the pose: which way the player has
 * moved across the foul line (mirrored; right on screen shuffles right),
 * from shoulder + hip center vs frame center. 0 when no torso is visible.
 */
export function shuffleFromPose(landmarks: readonly PoseLandmark[]): number {
  if (landmarks.length < 33) return 0;
  const leftShoulder = landmarks[LEFT_SHOULDER];
  const rightShoulder = landmarks[RIGHT_SHOULDER];
  const leftHip = landmarks[LEFT_HIP];
  const rightHip = landmarks[RIGHT_HIP];
  const shoulders = [leftShoulder, rightShoulder].filter(
    (lm): lm is PoseLandmark => usable(lm, 0.2),
  );
  if (shoulders.length === 0) return 0;
  const hips = [leftHip, rightHip].filter((lm): lm is PoseLandmark =>
    usable(lm, 0.2),
  );
  const shoulderX =
    shoulders.reduce((sum, lm) => sum + lm.x, 0) / shoulders.length;
  let centerX = shoulderX;
  if (hips.length > 0) {
    const hipX = hips.reduce((sum, lm) => sum + lm.x, 0) / hips.length;
    centerX = (shoulderX + hipX) / 2;
  }
  // Mirror camera; +1 = player has shifted toward screen right.
  const mirrored = 1 - centerX; // 0…1 mirrored x
  const offset = mirrored - 0.5;
  return clamp(offset / 0.22, -1, 1);
}

/** Aim offset in radians from the current pose, or 0 when no arm is visible. */
export function aimFromPose(landmarks: readonly PoseLandmark[]): number {
  if (landmarks.length < 33) return 0;
  const arms = [
    readArm(landmarks, RIGHT_WRIST, RIGHT_SHOULDER),
    readArm(landmarks, LEFT_WRIST, LEFT_SHOULDER),
  ].filter((arm): arm is ArmSample => arm !== undefined);
  if (arms.length === 0) return 0;
  // Prefer a raised arm; otherwise the first readable one.
  const arm = arms.find((candidate) => candidate.raised) ?? arms[0]!;
  return clamp(arm.offsetX / AIM_TRAVEL, -1, 1) * AIM_LIMIT_RAD;
}

export function powerFor(chargeSeconds: number, downSpeed: number): number {
  const held = clamp(chargeSeconds / CHARGE_FULL_SECONDS, 0, 1);
  const flick = clamp(downSpeed / 3, 0, 0.4);
  return clamp(0.18 + held * 0.6 + flick, 0.18, 1);
}

interface ArmChoice extends ArmSample {
  readonly wristIndex: number;
  readonly shoulderIndex: number;
}

function chooseArm(landmarks: readonly PoseLandmark[]): ArmChoice | undefined {
  if (landmarks.length < 33) return undefined;
  const right = readArm(landmarks, RIGHT_WRIST, RIGHT_SHOULDER);
  const left = readArm(landmarks, LEFT_WRIST, LEFT_SHOULDER);
  const tag = (
    arm: ArmSample | undefined,
    wristIndex: number,
    shoulderIndex: number,
  ): ArmChoice | undefined =>
    arm === undefined ? undefined : { ...arm, wristIndex, shoulderIndex };

  const rightChoice = tag(right, RIGHT_WRIST, RIGHT_SHOULDER);
  const leftChoice = tag(left, LEFT_WRIST, LEFT_SHOULDER);
  if (right?.raised) return rightChoice;
  if (left?.raised) return leftChoice;
  return rightChoice ?? leftChoice;
}

export class PoseThrowDetector {
  private phase: "idle" | "armed" = "idle";
  private armedArm: "left" | "right" | undefined;
  private chargeStartedAt = 0;
  private previousWrist: { x: number; y: number; t: number } | undefined;
  private lastDownSpeed = 0;
  private lastHookSpeed = 0;
  private lastAim = 0;

  get charging(): boolean {
    return this.phase === "armed";
  }

  reset(): void {
    this.phase = "idle";
    this.armedArm = undefined;
    this.chargeStartedAt = 0;
    this.previousWrist = undefined;
    this.lastDownSpeed = 0;
    this.lastHookSpeed = 0;
    this.lastAim = 0;
  }

  /** Current aim offset in radians. */
  get aim(): number {
    return this.lastAim;
  }

  /** Feed one pose frame at time `t` (ms). Returns zero or more events. */
  feed(landmarks: readonly PoseLandmark[], t: number): PoseThrowEvent[] {
    const events: PoseThrowEvent[] = [];
    const arm = chooseArm(landmarks);

    if (arm === undefined) {
      if (this.phase === "armed") {
        this.reset();
        events.push({ type: "cancel" });
      }
      this.previousWrist = undefined;
      return events;
    }

    // Which side is this arm?
    const side =
      arm.wristIndex === RIGHT_WRIST ? ("right" as const) : ("left" as const);

    const wrist = arm.wrist;
    const shoulder = arm.shoulder;

    // Velocity in normalized image units per second.
    let downSpeed = 0;
    let hookSpeed = 0;
    const previous = this.previousWrist;
    if (previous !== undefined && t > previous.t) {
      const dt = (t - previous.t) / 1000;
      downSpeed = (wrist.y - previous.y) / dt; // +down
      hookSpeed = -(wrist.x - previous.x) / dt; // mirrored +right... keep raw; clamped later
      // Convert hook to mirrored screen right motion.
      hookSpeed = (wrist.x - previous.x) / dt;
    }
    this.previousWrist = { x: wrist.x, y: wrist.y, t };
    this.lastDownSpeed = downSpeed;

    const aim = clamp(arm.offsetX / AIM_TRAVEL, -1, 1) * AIM_LIMIT_RAD;
    const aimChanged = Math.abs(aim - this.lastAim) > 1e-4;
    this.lastAim = aim;

    if (this.phase === "idle") {
      if (arm.raised) {
        this.phase = "armed";
        this.armedArm = side;
        this.chargeStartedAt = t;
        this.lastHookSpeed = hookSpeed;
        events.push({ type: "chargeStart", aim });
      } else if (aimChanged) {
        events.push({ type: "aim", aim });
      }
      return events;
    }

    // Armed.
    if (aimChanged) events.push({ type: "aim", aim });
    void shoulder;

    // Keep tracking the arm that started charging when both are visible.
    const release =
      !arm.raised ||
      wrist.y > shoulder.y - RELEASE_MARGIN ||
      downSpeed > DOWN_SPEED_TRIGGER;

    if (release) {
      const chargeSeconds = clamp((t - this.chargeStartedAt) / 1000, 0, 30);
      const power = powerFor(chargeSeconds, clamp(downSpeed, 0, 4));
      const hook = clamp(hookSpeed * -0.35, -1, 1); // screen-right flick → +hook
      this.phase = "idle";
      this.armedArm = undefined;
      this.chargeStartedAt = 0;
      events.push({ type: "release", power, aim, hook });
    }

    return events;
  }
}
