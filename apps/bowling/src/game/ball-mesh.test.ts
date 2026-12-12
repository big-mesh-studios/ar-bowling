import { describe, expect, it } from "vitest";
import { SphereGeometry } from "@random-mesh/rmsl/scene";
import { computeMeshVolume } from "@random-mesh/rmsl-bvh-csg";
import { ballWithFingerHoles, BALL_RENDER_RADIUS } from "./ball-mesh";

describe("ball with finger holes", () => {
  it("produces a valid CSG mesh with reduced volume", () => {
    const plain = new SphereGeometry(BALL_RENDER_RADIUS, 48, 32);
    const holed = ballWithFingerHoles(BALL_RENDER_RADIUS);
    expect(holed.vertexCount).toBeGreaterThan(0);
    expect(holed.index).not.toBeNull();
    const idx = holed.index!;
    expect(idx.count % 3).toBe(0);
    const pos = holed.getAttribute("position")!;
    for (let i = 0; i < pos.count * 3; i++)
      expect(Number.isFinite(pos.array[i]!)).toBe(true);

    // Volume comparison via triangle scan.
    const sphereVolume = (4 / 3) * Math.PI * BALL_RENDER_RADIUS ** 3;
    const volume = Math.abs(computeMeshVolume(holed));
    expect(volume).toBeGreaterThan(sphereVolume * 0.5);
    expect(volume).toBeLessThan(sphereVolume);
    // Three drilled holes reduce volume but keep most of the ball.
    expect(sphereVolume - volume).toBeGreaterThan(0);
  });
});
