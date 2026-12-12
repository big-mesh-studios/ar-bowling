/** Revolved bowling-pin render mesh + material. */

import {
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  Mesh,
  MeshStandardMaterial,
} from "@random-mesh/rmsl/scene";
import { pinMesh } from "@ar-bowling/geometry";

export function createPinGeometry(): BufferGeometry {
  const data = pinMesh();
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(data.positions, 3));
  geometry.setAttribute("normal", new BufferAttribute(data.normals, 3));
  geometry.setAttribute("uv", new BufferAttribute(data.uvs, 2));
  geometry.setIndex(new BufferAttribute(data.indices, 1));
  return geometry;
}

export function createPinMaterial(): MeshStandardMaterial {
  return new MeshStandardMaterial({
    color: 0xf2f4f8,
    roughness: 0.38,
    metalness: 0.05,
  });
}

export function createPinRenderMesh(): Mesh {
  const mesh = new Mesh(createPinGeometry(), createPinMaterial());
  mesh.name = "pin";

  // Two red neck bands, the classic ten-pin marking. They sit a hair proud of
  // the lathe surface so they read at distance without z-fighting.
  const bandMaterial = new MeshStandardMaterial({
    color: 0xd21f36,
    roughness: 0.42,
    metalness: 0.04,
  });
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
