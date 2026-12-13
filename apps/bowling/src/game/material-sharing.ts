/**
 * Collapses the scene's plain materials onto a handful of shared instances.
 *
 * RMSL caches a compiled program per material, not per shader, so a scene that
 * gives every neon strip its own `MeshBasicMaterial` asks the driver to
 * compile a separate program for each one. The alley has hundreds of meshes
 * and close to a hundred materials, which turns the first render into a
 * multi-second (sometimes much longer) synchronous shader compile.
 *
 * The renderer uploads a material's uniforms immediately after calling the
 * mesh's `onBeforeRender`, so a shared material can carry a different colour,
 * opacity, roughness, side and texture per draw. This rewrites the plain
 * materials to do exactly that, leaving the genuinely custom ones — the wood
 * lane and ball, whose `colorNode` graphs sample their own textures — alone.
 */

import {
  Blending,
  DataTexture,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshStandardMaterial,
  type Material,
  type NodeMaterial,
  type Object3D,
  type Side,
  type Texture,
} from "@random-mesh/rmsl/scene";

interface Surface {
  readonly color: number;
  readonly opacity: number;
  readonly side: Side;
  readonly roughness: number;
  readonly metalness: number;
  readonly emissive: number;
  readonly map: Texture | null;
  readonly depthTest: boolean;
  readonly depthWrite: boolean;
  readonly blending: Blending;
}

type SharedKind = "basic" | "basic-mapped" | "lambert" | "standard";

const whiteTexture = new DataTexture(
  new Uint8Array([255, 255, 255, 255]),
  1,
  1,
);

const sharedMaterials = new Map<
  string,
  MeshBasicMaterial | MeshLambertMaterial | MeshStandardMaterial
>();

const mapIds = new WeakMap<object, number>();
let nextMapId = 1;
const mapIdOf = (map: Texture | null): string => {
  if (map === null) return "";
  const object = map as unknown as object;
  let id = mapIds.get(object);
  if (id === undefined) {
    id = nextMapId++;
    mapIds.set(object, id);
  }
  return String(id);
};

const sharedFor = (kind: SharedKind, transparent: boolean): Material => {
  const key = `${kind}:${transparent ? "transparent" : "opaque"}`;
  const existing = sharedMaterials.get(key);
  if (existing !== undefined) return existing;

  let material: MeshBasicMaterial | MeshLambertMaterial | MeshStandardMaterial;
  if (kind === "standard") {
    material = new MeshStandardMaterial({
      color: 0xffffff,
      transparent,
      roughness: 0.5,
      metalness: 0.5,
    });
  } else if (kind === "lambert") {
    material = new MeshLambertMaterial({
      color: 0xffffff,
      transparent,
      emissive: 0x000000,
    });
  } else {
    material = new MeshBasicMaterial({
      color: 0xffffff,
      transparent,
      // The mapped variant has to be constructed with a sampler so the
      // program contains one; draws then swap in the mesh's real texture.
      map: kind === "basic-mapped" ? whiteTexture : null,
    });
  }
  sharedMaterials.set(key, material);
  return material;
};

const hasCustomGraph = (material: NodeMaterial): boolean =>
  material.colorNode !== undefined ||
  material.opacityNode !== undefined ||
  material.roughnessNode !== undefined ||
  material.metalnessNode !== undefined ||
  material.emissiveNode !== undefined ||
  material.normalNode !== undefined ||
  material.positionNode !== undefined ||
  material.uvNode !== undefined ||
  material.vertexNode !== undefined ||
  material.fragmentNode !== undefined;

const asBasic = (material: Material): MeshBasicMaterial | undefined => {
  const basic = material as MeshBasicMaterial;
  return basic.isMeshBasicMaterial === true ? basic : undefined;
};

const asLambert = (material: Material): MeshLambertMaterial | undefined => {
  const lambert = material as MeshLambertMaterial;
  return lambert.isMeshLambertMaterial === true ? lambert : undefined;
};

const asStandard = (material: Material): MeshStandardMaterial | undefined => {
  const standard = material as MeshStandardMaterial;
  return standard.isMeshStandardMaterial === true ? standard : undefined;
};

const surfaceOf = (material: Material): Surface => {
  const basic = asBasic(material);
  const lambert = asLambert(material);
  const standard = asStandard(material);
  const coloured = basic ?? lambert ?? standard;
  if (coloured === undefined) {
    throw new Error("surfaceOf expects a basic, lambert or standard material");
  }
  return {
    color: coloured.color.getHex(),
    opacity: material.opacity,
    side: material.side,
    roughness: standard?.roughness ?? 1,
    metalness: standard?.metalness ?? 0,
    emissive: (lambert ?? standard)?.emissive.getHex() ?? 0,
    map: basic?.map ?? null,
    depthTest: material.depthTest,
    depthWrite: material.depthWrite,
    blending: material.blending,
  };
};

const applySurface = (material: Material, surface: Surface): void => {
  const basic = asBasic(material);
  const lambert = asLambert(material);
  const standard = asStandard(material);
  if (basic !== undefined) {
    basic.color.setHex(surface.color);
    if (surface.map !== null) basic.map = surface.map;
  } else if (lambert !== undefined) {
    lambert.color.setHex(surface.color);
    lambert.emissive.setHex(surface.emissive);
  } else if (standard !== undefined) {
    standard.color.setHex(surface.color);
    standard.emissive.setHex(surface.emissive);
    standard.roughness = surface.roughness;
    standard.metalness = surface.metalness;
  }
  material.opacity = surface.opacity;
  material.side = surface.side;
  material.depthTest = surface.depthTest;
  material.depthWrite = surface.depthWrite;
  material.blending = surface.blending;
};

const surfaceKeyOf = (
  kind: SharedKind,
  transparent: boolean,
  surface: Surface,
): string =>
  [
    kind,
    transparent ? "t" : "o",
    surface.color,
    surface.opacity,
    surface.side,
    surface.roughness,
    surface.metalness,
    surface.emissive,
    mapIdOf(surface.map),
    surface.depthTest ? 1 : 0,
    surface.depthWrite ? 1 : 0,
    surface.blending,
  ].join("|");

export interface MergeSurfaceInfo {
  key: string;
  surface: Surface;
  material: Material;
}

const mergeInfo = new WeakMap<object, MergeSurfaceInfo>();

export const getMergeSurfaceInfo = (
  mesh: object,
): MergeSurfaceInfo | undefined => mergeInfo.get(mesh);

export const setMergeSurfaceInfo = (
  mesh: object,
  info: MergeSurfaceInfo,
): void => {
  mergeInfo.set(mesh, info);
};

/**
 * Replaces every plain basic/standard material in the tree with a shared one,
 * preserving its per-draw appearance via `onBeforeRender`.
 */
export const sharePlainMaterials = (root: Object3D): void => {
  const rewrites: { mesh: Mesh; shared: Material; surface: Surface }[] = [];

  root.traverse((object) => {
    if (!object.isMesh) return;
    const mesh = object as Mesh;
    const material = mesh.material;
    if (material === undefined) return;

    const basic = asBasic(material);
    const lambert = asLambert(material);
    const standard = asStandard(material);
    if (basic === undefined && lambert === undefined && standard === undefined)
      return;
    if (material.precision !== null) return;
    if (material.blending !== Blending.NormalBlending) return;
    if ((material as NodeMaterial).isNodeMaterial !== true) return;
    if (hasCustomGraph(material as NodeMaterial)) return;

    const kind: SharedKind = basic
      ? basic.map !== null
        ? "basic-mapped"
        : "basic"
      : lambert
        ? "lambert"
        : "standard";

    rewrites.push({
      mesh,
      shared: sharedFor(kind, material.transparent),
      surface: surfaceOf(material),
    });
  });

  // Applied afterwards so toggling visibility and materials during the
  // traversal cannot disturb the walk.
  for (const { mesh, shared, surface } of rewrites) {
    const kind: SharedKind = asBasic(shared)
      ? (shared as MeshBasicMaterial).map !== null
        ? "basic-mapped"
        : "basic"
      : asLambert(shared)
        ? "lambert"
        : "standard";
    mergeInfo.set(mesh, {
      key: surfaceKeyOf(kind, shared.transparent, surface),
      surface,
      material: shared,
    });
    const previous = mesh.onBeforeRender;
    mesh.onBeforeRender = (renderer, scene, camera) => {
      applySurface(shared, surface);
      previous?.(renderer, scene, camera);
    };
    mesh.material = shared;
  }
};
