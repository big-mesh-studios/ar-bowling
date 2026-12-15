import { describe, expect, it } from "vitest";
import {
  DataTexture,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Scene,
  type Material,
} from "@random-mesh/rmsl/scene";
import { sharePlainMaterials } from "./material-sharing";

const plane = (material: Material): Mesh =>
  new Mesh(new PlaneGeometry(), material);

const basic = (color: number): MeshBasicMaterial =>
  new MeshBasicMaterial({ color });

const mapped = (texture: DataTexture): MeshBasicMaterial =>
  new MeshBasicMaterial({ map: texture });

describe("sharePlainMaterials", () => {
  it("gives two colours their own materials", () => {
    const scene = new Scene();
    const red = plane(basic(0xff0000));
    const blue = plane(basic(0x0000ff));
    scene.add(red, blue);

    sharePlainMaterials(scene);

    // One material per surface: a shared instance is never rewritten between
    // draws, since its uniforms upload once for each material of a frame.
    expect(red.material).not.toBe(blue.material);
    expect((red.material as MeshBasicMaterial).color.getHex()).toBe(0xff0000);
    expect((blue.material as MeshBasicMaterial).color.getHex()).toBe(0x0000ff);
  });

  it("shares one material between equal surfaces", () => {
    const scene = new Scene();
    const first = plane(basic(0x00ff00));
    const second = plane(basic(0x00ff00));
    scene.add(first, second);

    sharePlainMaterials(scene);

    expect(first.material).toBe(second.material);
  });

  it("gives two textures their own materials", () => {
    const scene = new Scene();
    const red = new DataTexture(new Uint8Array([255, 0, 0, 255]), 1, 1);
    const blue = new DataTexture(new Uint8Array([0, 0, 255, 255]), 1, 1);
    const paintedRed = plane(mapped(red));
    const paintedBlue = plane(mapped(blue));
    const paintedAgain = plane(mapped(red));
    scene.add(paintedRed, paintedBlue, paintedAgain);

    sharePlainMaterials(scene);

    expect((paintedRed.material as MeshBasicMaterial).map).toBe(red);
    expect((paintedBlue.material as MeshBasicMaterial).map).toBe(blue);
    // The same texture is one surface, so one material draws both meshes.
    expect(paintedAgain.material).toBe(paintedRed.material);
  });

  it("leaves no per-draw material rewrite on the mesh", () => {
    const scene = new Scene();
    const mesh = plane(basic(0xffffff));
    scene.add(mesh);

    sharePlainMaterials(scene);

    expect(mesh.onBeforeRender).toBeUndefined();
  });
});
