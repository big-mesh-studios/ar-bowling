/**
 * A low-poly bowler, adapted from ar-golf's `Golfer` skeleton.
 *
 * While no bowling motion has been detected, live MediaPipe pose drives the
 * arm/leg/torso bones (ar-golf's `mapPose`) — the avatar mirrors the player.
 * When a throw is detected, a scripted bowling release takes over: windup →
 * release → follow-through → recover, replacing golf's swing. Charging
 * pulls the right arm back a little; idle has a slow breathing bob.
 */

import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshLambertMaterial,
  SphereGeometry,
  type BufferGeometry,
} from "@random-mesh/rmsl/scene";
import type { PoseLandmark } from "@ar-bowling/vision";
import { mapPose, REST_POSE, type GolferPose } from "./pose-map";
import { Quaternion, Vector3D } from "./rig/math";
import type { Transform } from "./rig/transform";
import type { Bone, Skeleton } from "./rig/types";
import { BONES, golferSkeleton, RIG } from "./rig/skeleton";

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

const shortestDelta = (from: number, to: number): number => {
  const turn = Math.PI * 2;
  let delta = (to - from) % turn;
  if (delta > Math.PI) delta -= turn;
  if (delta < -Math.PI) delta += turn;
  return delta;
};

const smoothAngle = (current: number, target: number, blend: number): number =>
  current + shortestDelta(current, target) * blend;

const smoothPose = (
  current: GolferPose,
  target: GolferPose,
  blend: number,
): GolferPose => ({
  leftShoulder: smoothAngle(current.leftShoulder, target.leftShoulder, blend),
  leftElbow: smoothAngle(current.leftElbow, target.leftElbow, blend),
  rightShoulder: smoothAngle(
    current.rightShoulder,
    target.rightShoulder,
    blend,
  ),
  rightElbow: smoothAngle(current.rightElbow, target.rightElbow, blend),
  leftHip: smoothAngle(current.leftHip, target.leftHip, blend),
  leftKnee: smoothAngle(current.leftKnee, target.leftKnee, blend),
  rightHip: smoothAngle(current.rightHip, target.rightHip, blend),
  rightKnee: smoothAngle(current.rightKnee, target.rightKnee, blend),
  lean: smoothAngle(current.lean, target.lean, blend),
  twist: smoothAngle(current.twist, target.twist, blend),
});

function restTransform(bone: Bone): Transform {
  return {
    position: Vector3D.create(
      bone.position.x,
      bone.position.y,
      bone.position.z,
    ),
    rotation: { ...bone.rotation },
    scale: bone.scale,
  };
}

const LIVE_SMOOTHING = 13;
const THROW_DURATION = 0.9; // seconds

interface ThrowKey {
  readonly at: number;
  readonly rightShoulderX: number;
  readonly rightElbowX: number;
  readonly leftShoulderX: number;
  readonly leftElbowX: number;
  readonly leanX: number;
  readonly twistY: number;
  readonly kneeBend: number;
}

const THROW_KEYS: readonly ThrowKey[] = [
  {
    at: 0,
    rightShoulderX: 0.15,
    rightElbowX: 0.1,
    leftShoulderX: 0.1,
    leftElbowX: 0.1,
    leanX: 0,
    twistY: 0,
    kneeBend: 0,
  },
  {
    at: 0.32,
    rightShoulderX: -0.9,
    rightElbowX: -0.55,
    leftShoulderX: -0.25,
    leftElbowX: 0.2,
    leanX: 0.12,
    twistY: -0.35,
    kneeBend: 0.12,
  }, // windup
  {
    at: 0.48,
    rightShoulderX: 0.85,
    rightElbowX: 0.05,
    leftShoulderX: 0.3,
    leftElbowX: -0.1,
    leanX: -0.12,
    twistY: 0.35,
    kneeBend: 0.1,
  }, // release
  {
    at: 0.62,
    rightShoulderX: 1.15,
    rightElbowX: 0.3,
    leftShoulderX: 0.45,
    leftElbowX: 0.1,
    leanX: -0.05,
    twistY: 0.4,
    kneeBend: 0.1,
  }, // follow-through
  {
    at: 1,
    rightShoulderX: 0.15,
    rightElbowX: 0.1,
    leftShoulderX: 0.1,
    leftElbowX: 0.1,
    leanX: 0,
    twistY: 0,
    kneeBend: 0,
  },
];

const smooth = (t: number): number => t * t * (3 - 2 * t);

function sampleThrow(fraction: number): ThrowKey {
  const f = clamp(fraction, 0, 1);
  for (let index = 0; index < THROW_KEYS.length - 1; index++) {
    const a = THROW_KEYS[index]!;
    const b = THROW_KEYS[index + 1]!;
    if (f >= a.at && f <= b.at) {
      const t = smooth((f - a.at) / (b.at - a.at || 1));
      const mix = (x: number, y: number): number => x + (y - x) * t;
      return {
        at: f,
        rightShoulderX: mix(a.rightShoulderX, b.rightShoulderX),
        rightElbowX: mix(a.rightElbowX, b.rightElbowX),
        leftShoulderX: mix(a.leftShoulderX, b.leftShoulderX),
        leftElbowX: mix(a.leftElbowX, b.leftElbowX),
        leanX: mix(a.leanX, b.leanX),
        twistY: mix(a.twistY, b.twistY),
        kneeBend: mix(a.kneeBend, b.kneeBend),
      };
    }
  }
  return THROW_KEYS[THROW_KEYS.length - 1]!;
}

export class Bowler {
  readonly root = new Group();
  private readonly body = new Group();
  private readonly skeleton: Skeleton = golferSkeleton();
  private readonly bones = new Map<string, Group>();
  private readonly geometries: BufferGeometry[] = [];
  private readonly shirt: MeshLambertMaterial;
  private applied: GolferPose = { ...REST_POSE };
  private charge = 0;
  private throwProgress: number | undefined;
  private aim = 0;

  constructor(colour = "#2E7BFF") {
    const skin = new MeshLambertMaterial({ color: 0xd6a27c });
    const trousers = new MeshLambertMaterial({ color: 0x25313b });
    const shoes = new MeshLambertMaterial({ color: 0x141a1e });
    const cap = new MeshLambertMaterial({ color: 0x1d2a32 });
    this.shirt = new MeshLambertMaterial({ color: 0xffffff });
    this.shirt.color.setStyle(colour);

    const mesh = (
      geometry: BufferGeometry,
      material: MeshLambertMaterial,
    ): Mesh => {
      this.geometries.push(geometry);
      return new Mesh(geometry, material);
    };

    for (const bone of this.skeleton.bones) {
      const group = new Group();
      group.name = bone.id;
      this.bones.set(bone.id, group);
    }
    for (const bone of this.skeleton.bones) {
      const group = this.bones.get(bone.id)!;
      const parent =
        bone.parent === null ? this.body : this.bones.get(bone.parent)!;
      parent.add(group);
    }

    const at = (id: string, ...objects: Mesh[]): void => {
      this.bones.get(id)!.add(...objects);
    };

    const hips = mesh(new BoxGeometry(0.6, 0.28, 0.34), trousers);
    at(BONES.hips, hips);
    const torso = mesh(new BoxGeometry(0.72, 0.76, 0.38), this.shirt);
    torso.position.y = 0.42;
    at(BONES.torso, torso);
    const head = mesh(new SphereGeometry(0.205, 12, 10), skin);
    const capMesh = mesh(new BoxGeometry(0.34, 0.1, 0.34), cap);
    capMesh.position.set(0, 0.18, 0.03);
    at(BONES.neck, head, capMesh);

    const buildArm = (
      upperArm: string,
      lowerArm: string,
      hand: string,
    ): void => {
      const upper = mesh(new BoxGeometry(0.14, RIG.upperArm, 0.16), this.shirt);
      upper.position.y = -RIG.upperArm / 2;
      at(upperArm, upper);
      const lower = mesh(new BoxGeometry(0.13, RIG.lowerArm, 0.15), this.shirt);
      lower.position.y = -RIG.lowerArm / 2;
      at(lowerArm, lower);
      const wrist = mesh(new SphereGeometry(0.1, 8, 6), skin);
      at(hand, wrist);
    };
    buildArm(BONES.leftUpperArm, BONES.leftLowerArm, BONES.leftHand);
    buildArm(BONES.rightUpperArm, BONES.rightLowerArm, BONES.rightHand);

    const buildLeg = (
      upperLeg: string,
      lowerLeg: string,
      foot: string,
    ): void => {
      const upper = mesh(new BoxGeometry(0.2, RIG.upperLeg, 0.24), trousers);
      upper.position.y = -RIG.upperLeg / 2;
      at(upperLeg, upper);
      const lower = mesh(new BoxGeometry(0.2, RIG.lowerLeg, 0.24), trousers);
      lower.position.y = -RIG.lowerLeg / 2;
      at(lowerLeg, lower);
      const shoe = mesh(new BoxGeometry(0.22, 0.11, 0.36), shoes);
      shoe.position.set(0, 0, -0.05);
      at(foot, shoe);
    };
    buildLeg(BONES.leftUpperLeg, BONES.leftLowerLeg, BONES.leftFoot);
    buildLeg(BONES.rightUpperLeg, BONES.rightLowerLeg, BONES.rightFoot);

    // Put a little glow on the shirt trim? Keep simple.
    void CylinderGeometry;

    this.root.add(this.body);
    this.applyLocal(this.restLocal());
  }

  setColour(colour: string): void {
    this.shirt.color.setStyle(colour);
  }

  /** Position + heading at the foul line. `x` shuffles lane position. */
  place(x: number, aim: number, z: number): void {
    this.aim = aim;
    this.root.position.set(x, 0, z);
    // Lane runs in -Z; rotation.y = PI faces local +Z toward world -Z.
    this.root.rotation.y = Math.PI - aim;
  }

  setCharging(amount: number): void {
    this.charge = clamp(amount, 0, 1);
  }

  /** Play the bowling throw animation; overrides live pose while playing. */
  playThrow(): void {
    this.throwProgress = 0;
    this.charge = 0;
  }

  get throwing(): boolean {
    return this.throwProgress !== undefined;
  }

  idle(time: number, dt = 1 / 60, pose?: readonly PoseLandmark[]): void {
    const step = Math.min(0.05, Math.max(0.001, dt));

    if (this.throwProgress !== undefined) {
      this.throwProgress += step / THROW_DURATION;
      if (this.throwProgress >= 1) this.throwProgress = undefined;
      else {
        this.applyThrow(this.throwProgress);
        return;
      }
    }

    this.body.position.y = Math.sin(time * 1.7) * 0.012;

    const target = mapPose(pose);
    const blend = 1 - Math.exp(-LIVE_SMOOTHING * step);
    this.applied = smoothPose(this.applied, target, blend);

    const local = this.restLocal();
    const a = pose === undefined ? 0.35 : 0; // settle toward live mirror
    const sway = Math.sin(time * 1.25) * 0.02 * a;

    // Bowling address posture, gently blended with live pose.
    const baseLean = pose === undefined ? 0.18 : 0.08;

    this.rotate(
      local,
      BONES.torso,
      baseLean,
      this.applied.twist,
      this.applied.lean + sway,
    );
    this.rotate(
      local,
      BONES.neck,
      -baseLean * 0.4,
      -this.applied.twist * 0.35,
      -this.applied.lean * 0.4,
    );

    // Right (throwing) arm: resting back a little; charging pulls back more.
    const chargePull = this.charge * 0.5;
    this.rotate(
      local,
      BONES.rightUpperArm,
      -0.45 - chargePull + this.applied.rightShoulder * 0.5,
      0,
      this.applied.rightShoulder * 0.3 - 0.1,
    );
    this.rotate(
      local,
      BONES.rightLowerArm,
      -0.25 - chargePull * 0.6 + this.applied.rightElbow * 0.5,
      0,
      0,
    );
    this.rotate(
      local,
      BONES.leftUpperArm,
      -0.2 + this.applied.leftShoulder * 0.5,
      0,
      this.applied.leftShoulder * 0.3 + 0.1,
    );
    this.rotate(
      local,
      BONES.leftLowerArm,
      -0.15 + this.applied.leftElbow * 0.5,
      0,
      0,
    );
    this.rotate(local, BONES.leftUpperLeg, 0, 0, this.applied.leftHip + 0.04);
    this.rotate(local, BONES.leftLowerLeg, -0.24, 0, this.applied.leftKnee);
    this.rotate(local, BONES.rightUpperLeg, 0, 0, this.applied.rightHip - 0.04);
    this.rotate(local, BONES.rightLowerLeg, -0.24, 0, this.applied.rightKnee);

    this.applyLocal(local);
  }

  private applyThrow(fraction: number): void {
    const key = sampleThrow(fraction);
    const local = this.restLocal();
    this.rotate(local, BONES.torso, key.leanX, key.twistY, 0);
    this.rotate(local, BONES.neck, -key.leanX * 0.4, -key.twistY * 0.35, 0);
    this.rotate(local, BONES.rightUpperArm, key.rightShoulderX, 0, 0);
    this.rotate(local, BONES.rightLowerArm, key.rightElbowX, 0, 0);
    this.rotate(local, BONES.leftUpperArm, key.leftShoulderX, 0, 0);
    this.rotate(local, BONES.leftLowerArm, key.leftElbowX, 0, 0);
    this.rotate(local, BONES.leftUpperLeg, key.kneeBend * 0.3, 0, 0);
    this.rotate(local, BONES.leftLowerLeg, -key.kneeBend, 0, 0);
    this.rotate(local, BONES.rightUpperLeg, key.kneeBend * 0.3, 0, 0);
    this.rotate(local, BONES.rightLowerLeg, -key.kneeBend, 0, 0);
    this.applyLocal(local);
    // Advance body bob.
    this.body.position.y = -Math.sin(clamp(fraction, 0, 1) * Math.PI) * 0.03;
  }

  private restLocal(): Map<string, Transform> {
    const local = new Map<string, Transform>();
    for (const bone of this.skeleton.bones) {
      local.set(bone.id, restTransform(bone));
    }
    return local;
  }

  private rotate(
    local: Map<string, Transform>,
    id: string,
    x: number,
    y: number,
    z: number,
  ): void {
    const transform = local.get(id);
    if (transform === undefined) return;
    transform.rotation = Quaternion.fromEuler(Vector3D.create(x, y, z));
  }

  private applyLocal(local: ReadonlyMap<string, Transform>): void {
    for (const [id, group] of this.bones) {
      const transform = local.get(id);
      if (transform === undefined) continue;
      group.position.set(
        transform.position.x,
        transform.position.y,
        transform.position.z,
      );
      group.quaternion.set(
        transform.rotation.x,
        transform.rotation.y,
        transform.rotation.z,
        transform.rotation.w,
      );
      group.scale.set(transform.scale, transform.scale, transform.scale);
    }
  }

  dispose(): void {
    for (const geometry of this.geometries) geometry.dispose();
  }
}
