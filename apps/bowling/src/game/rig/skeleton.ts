/**
 * The golfer's skeleton: the same joint tree the primitive avatar has always
 * had, written down in the voxel-rigger's bone vocabulary so a keyframed
 * motion can drive it.
 *
 * The rig is deliberately small. Hips carry the legs; a single torso bone
 * carries the chest, head and both arms, so a turn at the waist moves the whole
 * upper body the way `upperBody` used to. Arms and legs each hang from a parent
 * joint along local −Y.
 */

import { Vector3D } from "./math";
import type { Bone, Skeleton } from "./types";

/** The joints the golfer's motion and live-pose mapping address by name. */
export const BONES = {
  hips: "hips",
  torso: "torso",
  neck: "neck",
  leftUpperArm: "upper-arm.left",
  leftLowerArm: "lower-arm.left",
  leftHand: "hand.left",
  rightUpperArm: "upper-arm.right",
  rightLowerArm: "lower-arm.right",
  rightHand: "hand.right",
  leftUpperLeg: "upper-leg.left",
  leftLowerLeg: "lower-leg.left",
  leftFoot: "foot.left",
  rightUpperLeg: "upper-leg.right",
  rightLowerLeg: "lower-leg.right",
  rightFoot: "foot.right",
} as const;

/** The dimensions the mesh builder and the skeleton both work in. */
export const RIG = {
  /** Height of the hip joint above the avatar's root. */
  hipHeight: 0.74,
  /** Shoulder joint centre above the hips. */
  shoulderHeight: 0.76,
  shoulderSpread: 0.29,
  upperArm: 0.34,
  lowerArm: 0.34,
  hipSpread: 0.17,
  upperLeg: 0.36,
  lowerLeg: 0.32,
  /** Head centre above the hips. */
  headHeight: 1.02,
} as const;

/** A bone resting at `position` from its parent, facing as the figure does. */
function bone(
  id: string,
  parent: string | null,
  x: number,
  y: number,
  z: number,
): Bone {
  return {
    id,
    name: id,
    parent,
    position: Vector3D.create(x, y, z),
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    scale: 1,
  };
}

/** The golfer's rest skeleton, in avatar units. */
export function golferSkeleton(): Skeleton {
  return {
    name: "golfer",
    bones: [
      bone(BONES.hips, null, 0, RIG.hipHeight, 0),
      bone(BONES.torso, BONES.hips, 0, 0, 0),
      bone(BONES.neck, BONES.torso, 0, RIG.headHeight, 0),

      bone(
        BONES.leftUpperArm,
        BONES.torso,
        -RIG.shoulderSpread,
        RIG.shoulderHeight,
        0,
      ),
      bone(BONES.leftLowerArm, BONES.leftUpperArm, 0, -RIG.upperArm, 0),
      bone(BONES.leftHand, BONES.leftLowerArm, 0, -RIG.lowerArm, 0),

      bone(
        BONES.rightUpperArm,
        BONES.torso,
        RIG.shoulderSpread,
        RIG.shoulderHeight,
        0,
      ),
      bone(BONES.rightLowerArm, BONES.rightUpperArm, 0, -RIG.upperArm, 0),
      bone(BONES.rightHand, BONES.rightLowerArm, 0, -RIG.lowerArm, 0),

      bone(BONES.leftUpperLeg, BONES.hips, -RIG.hipSpread, 0, 0),
      bone(BONES.leftLowerLeg, BONES.leftUpperLeg, 0, -RIG.upperLeg, 0),
      bone(BONES.leftFoot, BONES.leftLowerLeg, 0, -RIG.lowerLeg, 0),

      bone(BONES.rightUpperLeg, BONES.hips, RIG.hipSpread, 0, 0),
      bone(BONES.rightLowerLeg, BONES.rightUpperLeg, 0, -RIG.upperLeg, 0),
      bone(BONES.rightFoot, BONES.rightLowerLeg, 0, -RIG.lowerLeg, 0),
    ],
  };
}

/** The parent of every bone, for walking a local pose into world space. */
export function boneParents(skeleton: Skeleton): Map<string, string | null> {
  return new Map(skeleton.bones.map((bone) => [bone.id, bone.parent]));
}
