/**
 * Data that is expensive to make on the main thread but needs no DOM: the
 * CSG-drilled ball, the revolved pin, and the procedural swirl/wood pixels.
 * The worker builds it, transfers typed arrays, and the main thread only wraps
 * them in RMSL objects.
 */

import { BufferAttribute, BufferGeometry } from "@random-mesh/rmsl/scene";

export interface MeshData {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
}

export interface TextureData {
  readonly pixels: Uint8Array;
  readonly width: number;
  readonly height: number;
}

export interface BakedAssets {
  readonly ball: MeshData;
  readonly pin: MeshData;
  readonly laneWood: TextureData;
  readonly approachWood: TextureData;
  readonly swirl: TextureData;
}

export interface BakeProgress {
  readonly phase: string;
  readonly detail: string;
  /** Overall completion, 0…1. */
  readonly value: number;
}

export type AssetRequest = { readonly type: "bake" };

export type AssetResponse =
  | ({ readonly type: "progress" } & BakeProgress)
  | { readonly type: "done"; readonly assets: BakedAssets }
  | { readonly type: "error"; readonly message: string };

/** Copies a geometry's attributes into transferable arrays. */
export const toMeshData = (geometry: BufferGeometry): MeshData => {
  const positions = geometry.getAttribute("position");
  const normals = geometry.getAttribute("normal");
  const uvs = geometry.getAttribute("uv");
  const indices = geometry.index;

  if (positions === undefined) {
    throw new Error("geometry has no position attribute");
  }

  const asFloat32 = (attribute: BufferAttribute | undefined): Float32Array =>
    attribute === undefined
      ? new Float32Array(0)
      : attribute.array instanceof Float32Array
        ? attribute.array
        : new Float32Array(attribute.array);

  return {
    positions: asFloat32(positions),
    normals: asFloat32(normals),
    uvs: asFloat32(uvs),
    indices:
      indices === null
        ? new Uint32Array(0)
        : indices.array instanceof Uint32Array
          ? indices.array
          : new Uint32Array(indices.array),
  };
};

/** Wraps transferred mesh data in an RMSL geometry. */
export const toBufferGeometry = (data: MeshData): BufferGeometry => {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(data.positions, 3));
  if (data.normals.length > 0) {
    geometry.setAttribute("normal", new BufferAttribute(data.normals, 3));
  }
  if (data.uvs.length > 0) {
    geometry.setAttribute("uv", new BufferAttribute(data.uvs, 2));
  }
  if (data.indices.length > 0) {
    geometry.setIndex(new BufferAttribute(data.indices, 1));
  }
  return geometry;
};

/** Every buffer inside the baked assets, for `postMessage` transfer lists. */
export const assetTransferables = (assets: BakedAssets): Transferable[] => [
  ...new Set([
    assets.ball.positions.buffer,
    assets.ball.normals.buffer,
    assets.ball.uvs.buffer,
    assets.ball.indices.buffer,
    assets.pin.positions.buffer,
    assets.pin.normals.buffer,
    assets.pin.uvs.buffer,
    assets.pin.indices.buffer,
    assets.laneWood.pixels.buffer,
    assets.approachWood.pixels.buffer,
    assets.swirl.pixels.buffer,
  ]),
];
