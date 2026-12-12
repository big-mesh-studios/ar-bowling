/**
 * Maps MediaPipe pose landmarks onto the low-poly golfer's joint angles.
 *
 * The avatar is a simple 2.5D rig: limbs hang along local −Y and rotate about
 * Z in its frontal plane. That is a good match for a webcam view, where the
 * useful signal is how high and how far to each side the hands, elbows, knees
 * and shoulders are. Depth (landmark z) is ignored for limb control because it
 * is noisy and the rig has no real 3D IK; only a mild torso twist uses it.
 *
 * Landmarks are mirrored exactly like the swing hand: the camera image is a
 * mirror of what the player sees, so their left hand ends up on the left of the
 * screen and on the avatar's left side.
 */

import type { PoseLandmark } from "@ar-bowling/vision";

export interface GolferPose {
  readonly leftShoulder: number;
  readonly leftElbow: number;
  readonly rightShoulder: number;
  readonly rightElbow: number;
  readonly leftHip: number;
  readonly leftKnee: number;
  readonly rightHip: number;
  readonly rightKnee: number;
  readonly lean: number;
  readonly twist: number;
}

/** A relaxed address pose. Every unnamed joint returns to this. */
export const REST_POSE: GolferPose = {
  leftShoulder: 0.1,
  leftElbow: 0,
  rightShoulder: -0.1,
  rightElbow: 0,
  leftHip: 0,
  leftKnee: 0,
  rightHip: 0,
  rightKnee: 0,
  lean: 0,
  twist: 0,
};

const MIN_VISIBILITY = 0.25;
const MIN_SEGMENT = 0.01;

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

interface Point {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

const usable = (landmark: PoseLandmark | undefined): landmark is PoseLandmark =>
  landmark !== undefined &&
  Number.isFinite(landmark.x) &&
  Number.isFinite(landmark.y) &&
  (landmark.visibility ?? 1) >= MIN_VISIBILITY;

const mirror = (landmark: PoseLandmark): Point => ({
  x: 1 - landmark.x,
  y: landmark.y,
  z: landmark.z ?? 0,
});

/** Angle of a limb from the avatar's straight-down rest direction. */
const segmentAngle = (from: Point, to: Point): number | undefined => {
  const vx = to.x - from.x;
  const vy = -(to.y - from.y);
  if (Math.hypot(vx, vy) < MIN_SEGMENT) return undefined;
  // A mesh built along −Y rotated by θ points at (sin θ, −cos θ).
  return Math.atan2(vx, -vy);
};

const limb = (
  upperA: PoseLandmark | undefined,
  middle: PoseLandmark | undefined,
  end: PoseLandmark | undefined,
): { readonly upper: number; readonly lower: number } | undefined => {
  if (!usable(upperA) || !usable(middle) || !usable(end)) return undefined;
  const upper = segmentAngle(mirror(upperA), mirror(middle));
  const lower = segmentAngle(mirror(middle), mirror(end));
  if (upper === undefined || lower === undefined) return undefined;
  return { upper, lower };
};

/**
 * Converts one pose (or `undefined` when no pose is visible) into the full set
 * of rig angles. Missing joints keep the rest value, so a half-visible player
 * still produces a stable avatar instead of snapping a limb to zero.
 */
export const mapPose = (
  landmarks: readonly PoseLandmark[] | undefined,
): GolferPose => {
  if (landmarks === undefined || landmarks.length < 33) return REST_POSE;

  let leftShoulder = REST_POSE.leftShoulder;
  let leftElbow = REST_POSE.leftElbow;
  let rightShoulder = REST_POSE.rightShoulder;
  let rightElbow = REST_POSE.rightElbow;
  let leftHip = REST_POSE.leftHip;
  let leftKnee = REST_POSE.leftKnee;
  let rightHip = REST_POSE.rightHip;
  let rightKnee = REST_POSE.rightKnee;

  const leftArm = limb(landmarks[11], landmarks[13], landmarks[15]);
  if (leftArm !== undefined) {
    leftShoulder = leftArm.upper;
    leftElbow = leftArm.lower - leftArm.upper;
  }

  const rightArm = limb(landmarks[12], landmarks[14], landmarks[16]);
  if (rightArm !== undefined) {
    rightShoulder = rightArm.upper;
    rightElbow = rightArm.lower - rightArm.upper;
  }

  const leftLeg = limb(landmarks[23], landmarks[25], landmarks[27]);
  if (leftLeg !== undefined) {
    leftHip = clamp(leftLeg.upper, -0.45, 0.45);
    leftKnee = clamp(leftLeg.lower - leftLeg.upper, -0.7, 0.7);
  }

  const rightLeg = limb(landmarks[24], landmarks[26], landmarks[28]);
  if (rightLeg !== undefined) {
    rightHip = clamp(rightLeg.upper, -0.45, 0.45);
    rightKnee = clamp(rightLeg.lower - rightLeg.upper, -0.7, 0.7);
  }

  let lean = 0;
  if (usable(landmarks[11]) && usable(landmarks[12])) {
    const left = mirror(landmarks[11]);
    const right = mirror(landmarks[12]);
    // The image's Y axis points down; the avatar's points up.
    lean = clamp(
      Math.atan2(-(right.y - left.y), right.x - left.x),
      -0.35,
      0.35,
    );
  }

  let twist = 0;
  if (usable(landmarks[11]) && usable(landmarks[12])) {
    // A turned torso puts one shoulder a little closer to the camera. Keep the
    // effect mild so landmark depth noise cannot spin the avatar.
    const depthDelta = (landmarks[11].z ?? 0) - (landmarks[12].z ?? 0);
    twist = clamp(depthDelta * 0.8, -0.45, 0.45);
  }

  return {
    leftShoulder,
    leftElbow,
    rightShoulder,
    rightElbow,
    leftHip,
    leftKnee,
    rightHip,
    rightKnee,
    lean,
    twist,
  };
};
