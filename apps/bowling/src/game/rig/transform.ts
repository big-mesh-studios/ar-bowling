/**
 * Rigid transforms and the quaternion arithmetic that runs between them,
 * repurposed from the voxel-rigger's `skeleton/transform.ts`.
 *
 * Everything a bone carries — where it sits, how it is turned, how large it is
 * drawn — is one of these. A transform is composed down a bone chain the way a
 * pose is.
 */

import { Quaternion, Vector3D } from "./math";

/** Where something sits, how it is turned, and how large it is drawn. */
export interface Transform {
  position: Vector3D;
  rotation: Quaternion;
  scale: number;
}

/** A transform that moves nothing. */
export function identityTransform(): Transform {
  return {
    position: Vector3D.create(0, 0, 0),
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    scale: 1,
  };
}

/** A copy of `transform` that shares nothing with it. */
export function cloneTransform(transform: Transform): Transform {
  return {
    position: Vector3D.create(
      transform.position.x,
      transform.position.y,
      transform.position.z,
    ),
    rotation: { ...transform.rotation },
    scale: transform.scale,
  };
}

/** `a` followed by `b`, both read in the space `a` leaves. */
export function composeTransforms(
  parent: Transform,
  child: Transform,
  out: Transform = identityTransform(),
): Transform {
  const moved = Vector3D.multiplyScalar(child.position, parent.scale);
  Vector3D.rotateQuaternion(moved, parent.rotation, moved);

  out.position = Vector3D.add(parent.position, moved, out.position);
  out.rotation = Quaternion.multiply(
    parent.rotation,
    child.rotation,
    out.rotation,
  );
  out.scale = parent.scale * child.scale;
  return out;
}

/** Every bone's transform brought into the skeleton's own space. */
export function worldTransforms(
  parents: ReadonlyMap<string, string | null>,
  local: ReadonlyMap<string, Transform>,
): Map<string, Transform> {
  const world = new Map<string, Transform>();

  const walk = (id: string, seen: Set<string>): Transform => {
    const held = world.get(id);
    if (held !== undefined) return held;

    const own = local.get(id) ?? identityTransform();
    const parent = parents.get(id) ?? null;
    if (parent === null || seen.has(parent)) {
      world.set(id, own);
      return own;
    }

    seen.add(id);
    const composed = composeTransforms(walk(parent, seen), own);
    world.set(id, composed);
    return composed;
  };

  for (const id of local.keys()) walk(id, new Set());
  return world;
}
