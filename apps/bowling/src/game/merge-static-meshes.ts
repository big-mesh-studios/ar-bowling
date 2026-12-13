/**
 * Merges static meshes that share the same material surface into one draw.
 *
 * Material sharing made many meshes use the same material instance, but they
 * are still separate draw calls. On this project's low-end target the CPU-side
 * draw overhead dominates the frame. Merging static alley geometry by surface
 * collapses hundreds of draws into a handful while preserving per-surface
 * appearance.
 */

import {
  BufferAttribute,
  BufferGeometry,
  Matrix3,
  Matrix4,
  Mesh,
  Vector3,
  type Material,
  type Object3D,
} from "@random-mesh/rmsl/scene";
import { getMergeSurfaceInfo, setMergeSurfaceInfo } from "./material-sharing";

interface MergeEntry {
  mesh: Mesh;
  geometry: BufferGeometry;
  matrix: Matrix4;
}

const isMergeCandidate = (mesh: Mesh): boolean => {
  if ((mesh as unknown as { isInstancedMesh?: boolean }).isInstancedMesh)
    return false;
  if (getMergeSurfaceInfo(mesh) === undefined) return false;
  const geometry = mesh.geometry as BufferGeometry | undefined;
  if (geometry === undefined) return false;
  const position = geometry.getAttribute("position");
  if (position === undefined) return false;
  return true;
};

const toIndexArray = (
  index: { array: ArrayLike<number>; count: number } | null,
  vertexCount: number,
): Uint32Array => {
  if (index !== null) {
    const out = new Uint32Array(index.count);
    for (let i = 0; i < index.count; i++) out[i] = Number(index.array[i]);
    return out;
  }
  const out = new Uint32Array(vertexCount);
  for (let i = 0; i < vertexCount; i++) out[i] = i;
  return out;
};

const mergeGroup = (
  entries: MergeEntry[],
  root: Object3D,
): Mesh | undefined => {
  if (entries.length < 2) return undefined;

  let totalVerts = 0;
  let totalIndices = 0;
  let hasNormal = true;
  let hasUv = true;

  for (const { geometry } of entries) {
    const position = geometry.getAttribute("position")!;
    totalVerts += position.count;
    totalIndices += geometry.index?.count ?? position.count;
    if (geometry.getAttribute("normal") === undefined) hasNormal = false;
    if (geometry.getAttribute("uv") === undefined) hasUv = false;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = hasNormal ? new Float32Array(totalVerts * 3) : undefined;
  const uvs = hasUv ? new Float32Array(totalVerts * 2) : undefined;
  const indices = new Uint32Array(totalIndices);

  const p = new Vector3();
  const n = new Vector3();
  const normalMatrix = new Matrix3();

  let vertexOffset = 0;
  let indexOffset = 0;

  for (const { geometry, matrix } of entries) {
    const posAttr = geometry.getAttribute("position")!;
    const normAttr = hasNormal ? geometry.getAttribute("normal") : undefined;
    const uvAttr = hasUv ? geometry.getAttribute("uv") : undefined;
    const count = posAttr.count;
    normalMatrix.getNormalMatrix(matrix);

    for (let i = 0; i < count; i++) {
      p.set(
        Number(posAttr.array[i * 3]),
        Number(posAttr.array[i * 3 + 1]),
        Number(posAttr.array[i * 3 + 2]),
      ).applyMatrix4(matrix);
      positions[(vertexOffset + i) * 3] = p.x;
      positions[(vertexOffset + i) * 3 + 1] = p.y;
      positions[(vertexOffset + i) * 3 + 2] = p.z;

      if (normals && normAttr) {
        n.set(
          Number(normAttr.array[i * 3]),
          Number(normAttr.array[i * 3 + 1]),
          Number(normAttr.array[i * 3 + 2]),
        )
          .applyMatrix3(normalMatrix)
          .normalize();
        normals[(vertexOffset + i) * 3] = n.x;
        normals[(vertexOffset + i) * 3 + 1] = n.y;
        normals[(vertexOffset + i) * 3 + 2] = n.z;
      }

      if (uvs && uvAttr) {
        uvs[(vertexOffset + i) * 2] = Number(uvAttr.array[i * 2]);
        uvs[(vertexOffset + i) * 2 + 1] = Number(uvAttr.array[i * 2 + 1]);
      }
    }

    const srcIndex = toIndexArray(geometry.index ?? null, count);
    for (let i = 0; i < srcIndex.length; i++) {
      indices[indexOffset + i] = srcIndex[i]! + vertexOffset;
    }

    vertexOffset += count;
    indexOffset += srcIndex.length;
  }

  const merged = new BufferGeometry();
  merged.setAttribute("position", new BufferAttribute(positions, 3));
  if (normals) merged.setAttribute("normal", new BufferAttribute(normals, 3));
  if (uvs) merged.setAttribute("uv", new BufferAttribute(uvs, 2));
  merged.setIndex(new BufferAttribute(indices, 1));

  const first = entries[0]!.mesh;
  const mesh = new Mesh(merged, first.material as Material);
  mesh.name = first.name || "merged";
  mesh.onBeforeRender = first.onBeforeRender;
  mesh.visible = first.visible;
  const info = getMergeSurfaceInfo(first);
  if (info) setMergeSurfaceInfo(mesh, info);

  root.add(mesh);
  for (const { mesh: original } of entries) {
    original.parent?.remove(original);
  }
  return mesh;
};

export interface MergeStaticMeshesOptions {
  /** Skip this subtree (e.g. animated setter). */
  skip?: (object: Object3D) => boolean;
}

/**
 * Merges eligible static descendant meshes under `root` by shared surface key.
 * Returns number of source meshes removed.
 */
export const mergeStaticMeshes = (
  root: Object3D,
  options: MergeStaticMeshesOptions = {},
): number => {
  root.updateMatrixWorld(true);

  const groups = new Map<string, MergeEntry[]>();
  const skipRoot = new Set<Object3D>();

  root.traverse((object) => {
    if (options.skip?.(object)) skipRoot.add(object);
  });
  const isSkipped = (object: Object3D): boolean => {
    let current: Object3D | null = object;
    while (current !== null) {
      if (skipRoot.has(current)) return true;
      if (current === root) break;
      current = current.parent;
    }
    return false;
  };

  root.traverse((object) => {
    if ((object as Mesh).isMesh !== true) return;
    if (isSkipped(object)) return;
    const mesh = object as Mesh;
    if (!isMergeCandidate(mesh)) return;
    const info = getMergeSurfaceInfo(mesh);
    if (!info) return;
    const list = groups.get(info.key) ?? [];
    const matrix = new Matrix4()
      .copy(root.matrixWorld)
      .invert()
      .multiply(mesh.matrixWorld);
    list.push({ mesh, geometry: mesh.geometry as BufferGeometry, matrix });
    groups.set(info.key, list);
  });

  let removed = 0;
  for (const entries of groups.values()) {
    if (entries.length < 2) continue;
    const merged = mergeGroup(entries, root);
    if (merged) removed += entries.length - 1;
  }
  return removed;
};
