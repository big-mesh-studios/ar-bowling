/**
 * Collapses the scene's plain materials onto one shared instance per surface.
 *
 * RMSL shares a compiled program across materials whose graphs agree, so the
 * scene no longer needs one material per mesh to keep the driver's compile
 * count down. What it does still want is one material per *surface*: two
 * materials with the same values would upload the same uniforms twice, and a
 * material's uniforms are now uploaded once per material and frame. So this
 * keys a shared material by its full surface — colour, opacity, side,
 * roughness, metalness, emissive, texture, depth and blend state — and bakes
 * those values in when it makes it.
 *
 * This leaves the genuinely custom materials — the wood lane and ball, whose
 * `colorNode` graphs sample their own textures — alone.
 */

import {
  Blending,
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

/**
 * The one material of `kind` that draws `surface`, made with the surface's
 * values on first use. Materials are shared only when every value agrees, so a
 * shared instance never has to be rewritten between draws — a material's
 * uniforms are uploaded once per material and frame.
 */
const sharedFor = (
  kind: SharedKind,
  transparent: boolean,
  surface: Surface,
): Material => {
  const key = surfaceKeyOf(kind, transparent, surface);
  const existing = sharedMaterials.get(key);
  if (existing !== undefined) return existing;

  let material: MeshBasicMaterial | MeshLambertMaterial | MeshStandardMaterial;
  if (kind === "standard") material = new MeshStandardMaterial({ transparent });
  else if (kind === "lambert")
    material = new MeshLambertMaterial({ transparent });
  else material = new MeshBasicMaterial({ transparent });
  applySurface(material, surface);
  sharedMaterials.set(key, material);
  return material;
};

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
 * Replaces every plain material in the tree with the shared material of its
 * surface, and records that surface so static meshes of equal surfaces can be
 * merged. A material's uniforms upload once per material and frame, so a mesh
 * never rewrites its material between draws.
 */
export const sharePlainMaterials = (root: Object3D): void => {
  const rewrites: {
    mesh: Mesh;
    shared: Material;
    surface: Surface;
    key: string;
  }[] = [];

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
    const surface = surfaceOf(material);

    rewrites.push({
      mesh,
      shared: sharedFor(kind, material.transparent, surface),
      surface,
      key: surfaceKeyOf(kind, material.transparent, surface),
    });
  });

  // Applied afterwards so toggling visibility and materials during the
  // traversal cannot disturb the walk.
  for (const { mesh, shared, surface, key } of rewrites) {
    mergeInfo.set(mesh, { key, surface, material: shared });
    mesh.material = shared;
  }
};
