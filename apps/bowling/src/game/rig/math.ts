/**
 * The small vector/quaternion kit the rig needs.
 *
 * This is the same vocabulary `@big-mesh-studios/maths` provides to the
 * voxel-rigger, reduced to the handful of operations a skeleton and its
 * keyframes use. Keeping it local means the golfer can be posed without
 * pulling a full maths package into the game bundle.
 */

export interface Vector3D {
  x: number;
  y: number;
  z: number;
}

export interface Quaternion {
  x: number;
  y: number;
  z: number;
  w: number;
}

export const Vector3D = {
  create(x = 0, y = 0, z = 0): Vector3D {
    return { x, y, z };
  },

  add(a: Vector3D, b: Vector3D, out: Vector3D = Vector3D.create()): Vector3D {
    out.x = a.x + b.x;
    out.y = a.y + b.y;
    out.z = a.z + b.z;
    return out;
  },

  multiplyScalar(
    value: Vector3D,
    scale: number,
    out: Vector3D = Vector3D.create(),
  ): Vector3D {
    out.x = value.x * scale;
    out.y = value.y * scale;
    out.z = value.z * scale;
    return out;
  },

  subtract(
    a: Vector3D,
    b: Vector3D,
    out: Vector3D = Vector3D.create(),
  ): Vector3D {
    out.x = a.x - b.x;
    out.y = a.y - b.y;
    out.z = a.z - b.z;
    return out;
  },

  dot(a: Vector3D, b: Vector3D): number {
    return a.x * b.x + a.y * b.y + a.z * b.z;
  },

  /** `value` scaled to unit length; a zero vector stays zero. */
  normalize(value: Vector3D, out: Vector3D = Vector3D.create()): Vector3D {
    const length = Math.hypot(value.x, value.y, value.z) || 1;
    out.x = value.x / length;
    out.y = value.y / length;
    out.z = value.z / length;
    return out;
  },

  length(value: Vector3D): number {
    return Math.hypot(value.x, value.y, value.z);
  },

  /** `value` turned by `rotation`, the same way a parent bone turns a child. */
  rotateQuaternion(
    value: Vector3D,
    rotation: Quaternion,
    out: Vector3D = Vector3D.create(),
  ): Vector3D {
    const { x, y, z } = value;
    const { x: qx, y: qy, z: qz, w: qw } = rotation;

    // t = 2 * cross(q.xyz, value)
    const tx = 2 * (qy * z - qz * y);
    const ty = 2 * (qz * x - qx * z);
    const tz = 2 * (qx * y - qy * x);

    out.x = x + qw * tx + (qy * tz - qz * ty);
    out.y = y + qw * ty + (qz * tx - qx * tz);
    out.z = z + qw * tz + (qx * ty - qy * tx);
    return out;
  },
};

export const Quaternion = {
  create(x = 0, y = 0, z = 0, w = 1): Quaternion {
    return { x, y, z, w };
  },

  /** `a` followed by `b`. */
  multiply(
    a: Quaternion,
    b: Quaternion,
    out: Quaternion = Quaternion.create(),
  ): Quaternion {
    const ax = a.x;
    const ay = a.y;
    const az = a.z;
    const aw = a.w;

    out.x = ax * b.w + aw * b.x + ay * b.z - az * b.y;
    out.y = ay * b.w + aw * b.y + az * b.x - ax * b.z;
    out.z = az * b.w + aw * b.z + ax * b.y - ay * b.x;
    out.w = aw * b.w - ax * b.x - ay * b.y - az * b.z;
    return out;
  },

  /** The rotation that undoes `rotation`. */
  conjugate(
    rotation: Quaternion,
    out: Quaternion = Quaternion.create(),
  ): Quaternion {
    out.x = -rotation.x;
    out.y = -rotation.y;
    out.z = -rotation.z;
    out.w = rotation.w;
    return out;
  },

  normalize(
    rotation: Quaternion,
    out: Quaternion = Quaternion.create(),
  ): Quaternion {
    const length =
      Math.hypot(rotation.x, rotation.y, rotation.z, rotation.w) || 1;
    out.x = rotation.x / length;
    out.y = rotation.y / length;
    out.z = rotation.z / length;
    out.w = rotation.w / length;
    return out;
  },

  /** A turn of `angle` radians about one axis. */
  fromAxisAngle(
    axis: Vector3D,
    angle: number,
    out: Quaternion = Quaternion.create(),
  ): Quaternion {
    const half = angle / 2;
    const sin = Math.sin(half);
    const length = Vector3D.length(axis) || 1;

    out.x = (axis.x / length) * sin;
    out.y = (axis.y / length) * sin;
    out.z = (axis.z / length) * sin;
    out.w = Math.cos(half);
    return out;
  },

  /** The shortest turn that carries the unit vector `from` onto `to`. */
  fromUnitVectors(
    from: Vector3D,
    to: Vector3D,
    out: Quaternion = Quaternion.create(),
  ): Quaternion {
    const dot = Vector3D.dot(from, to);
    if (dot < -0.999999) {
      // Half a turn: any axis perpendicular to `from` works. Pick the one
      // with the smallest component so the cross product is well conditioned.
      const axis =
        Math.abs(from.x) < Math.abs(from.z)
          ? Vector3D.create(-from.y, from.x, 0)
          : Vector3D.create(0, -from.z, from.y);
      const length = Vector3D.length(axis) || 1;
      out.x = axis.x / length;
      out.y = axis.y / length;
      out.z = axis.z / length;
      out.w = 0;
      return out;
    }
    out.x = from.y * to.z - from.z * to.y;
    out.y = from.z * to.x - from.x * to.z;
    out.z = from.x * to.y - from.y * to.x;
    out.w = 1 + dot;
    return Quaternion.normalize(out, out);
  },

  /**
   * The turn of `turn.x` about x, then `turn.y` about the y that leaves, then
   * `turn.z` about the z — the order the voxel models are posed in, so a bone
   * reads the same three angles a part does.
   */
  fromEuler(turn: Vector3D, out: Quaternion = Quaternion.create()): Quaternion {
    const aboutX = Quaternion.fromAxisAngle(X_AXIS, turn.x);
    const aboutY = Quaternion.fromAxisAngle(Y_AXIS, turn.y);
    const aboutZ = Quaternion.fromAxisAngle(Z_AXIS, turn.z);

    Quaternion.multiply(aboutX, aboutY, SCRATCH);
    return Quaternion.multiply(SCRATCH, aboutZ, out);
  },

  /** The turn between `from` and `to`, `share` of the way along it. */
  slerp(
    from: Quaternion,
    to: Quaternion,
    share: number,
    out: Quaternion = Quaternion.create(),
  ): Quaternion {
    let end = to;
    let dot = from.x * to.x + from.y * to.y + from.z * to.z + from.w * to.w;

    // Two quaternions that face away from each other describe the same turn;
    // reading one backwards takes the short way round.
    if (dot < 0) {
      dot = -dot;
      end = { x: -to.x, y: -to.y, z: -to.z, w: -to.w };
    }

    if (dot > 0.9995) {
      out.x = from.x + (end.x - from.x) * share;
      out.y = from.y + (end.y - from.y) * share;
      out.z = from.z + (end.z - from.z) * share;
      out.w = from.w + (end.w - from.w) * share;
      return Quaternion.normalize(out, out);
    }

    const angle = Math.acos(Math.min(1, Math.max(-1, dot)));
    const sin = Math.sin(angle);
    const start = Math.sin((1 - share) * angle) / sin;
    const finish = Math.sin(share * angle) / sin;

    out.x = from.x * start + end.x * finish;
    out.y = from.y * start + end.y * finish;
    out.z = from.z * start + end.z * finish;
    out.w = from.w * start + end.w * finish;
    return out;
  },
};

const X_AXIS = Object.freeze(Vector3D.create(1, 0, 0));
const Y_AXIS = Object.freeze(Vector3D.create(0, 1, 0));
const Z_AXIS = Object.freeze(Vector3D.create(0, 0, 1));

/** Reused between turns, a turn being read off it and not kept. */
const SCRATCH: Quaternion = Quaternion.create();
