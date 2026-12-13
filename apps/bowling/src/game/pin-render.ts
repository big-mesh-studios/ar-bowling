/** Revolved bowling-pin render meshes + material. */

import {
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from "@random-mesh/rmsl/scene";
import { pinMesh } from "@ar-bowling/geometry";
import { toBufferGeometry, type MeshData } from "./asset-protocol";

/** The classic pin body, optionally from pre-baked worker data. */
export function createPinGeometry(data?: MeshData): BufferGeometry {
  if (data !== undefined) return toBufferGeometry(data);
  const mesh = pinMesh();
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(mesh.positions, 3));
  geometry.setAttribute("normal", new BufferAttribute(mesh.normals, 3));
  geometry.setAttribute("uv", new BufferAttribute(mesh.uvs, 2));
  geometry.setIndex(new BufferAttribute(mesh.indices, 1));
  return geometry;
}

export function createPinMaterial(): MeshStandardMaterial {
  return new MeshStandardMaterial({
    color: 0xf2f4f8,
    roughness: 0.38,
    metalness: 0.05,
  });
}

export function createPinBandMaterial(): MeshStandardMaterial {
  return new MeshStandardMaterial({
    color: 0xd21f36,
    roughness: 0.42,
    metalness: 0.04,
  });
}

const BAND_SPECS = [
  { y: 0.2465, radius: 0.0318 },
  { y: 0.2595, radius: 0.0334 },
] as const;

/**
 * All ten playable pins in three instanced draw calls: the body plus two neck
 * bands. Positions and rotations change every frame, so `write` stages one pin
 * and `commit` uploads the instance buffers once.
 */
export interface PinRenderSet {
  readonly group: Group;
  write(
    index: number,
    x: number,
    y: number,
    z: number,
    qx: number,
    qy: number,
    qz: number,
    qw: number,
    visible: boolean,
  ): void;
  commit(): void;
  dispose(): void;
}

export function createPinRenderSet(
  count: number,
  geometry: BufferGeometry = createPinGeometry(),
): PinRenderSet {
  const group = new Group();
  const material = createPinMaterial();
  const body = new InstancedMesh(geometry, material, count);
  body.name = "pins";
  group.add(body);

  const bandMaterial = createPinBandMaterial();
  const bandGeometries = BAND_SPECS.map(
    (spec) => new CylinderGeometry(spec.radius, spec.radius, 0.009, 28),
  );
  const bands = bandGeometries.map((bandGeometry, index) => {
    const mesh = new InstancedMesh(bandGeometry, bandMaterial, count);
    mesh.name = `pin-band-${index + 1}`;
    group.add(mesh);
    return mesh;
  });

  const position = new Vector3();
  const quaternion = new Quaternion();
  const scale = new Vector3(1, 1, 1);
  const matrix = new Matrix4();
  const bandMatrix = new Matrix4();
  const bandLocals = BAND_SPECS.map((spec) =>
    new Matrix4().makeTranslation(0, spec.y, 0),
  );

  return {
    group,
    write(index, x, y, z, qx, qy, qz, qw, visible) {
      // Hiding by moving the instance below the floor leaves no degenerate
      // zero-scale triangles in the draw.
      position.set(x, visible ? y : -10, z);
      quaternion.set(qx, qy, qz, qw);
      matrix.compose(position, quaternion, scale);
      body.setMatrixAt(index, matrix);
      for (let band = 0; band < bands.length; band++) {
        bandMatrix.multiplyMatrices(matrix, bandLocals[band]!);
        bands[band]!.setMatrixAt(index, bandMatrix);
      }
    },
    commit() {
      body.instanceMatrix.needsUpdate = true;
      for (const band of bands) band.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      for (const bandGeometry of bandGeometries) bandGeometry.dispose();
    },
  };
}

/** A single pin mesh, used by the fallback/test path. */
export function createPinRenderMesh(geometry?: BufferGeometry): Mesh {
  const mesh = new Mesh(geometry ?? createPinGeometry(), createPinMaterial());
  mesh.name = "pin";
  const bandMaterial = createPinBandMaterial();
  for (const [y, radius] of [
    [0.2465, 0.0318],
    [0.2595, 0.0334],
  ] as const) {
    const band = new Mesh(
      new CylinderGeometry(radius, radius, 0.009, 28),
      bandMaterial,
    );
    band.position.y = y;
    mesh.add(band);
  }
  return mesh;
}
