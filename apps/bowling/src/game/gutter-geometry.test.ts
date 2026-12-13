import { describe, expect, it } from "vitest";
import { GUTTER_WIDTH } from "./physics-world";
import { createGutterGeometry } from "./gutter-geometry";

describe("gutter geometry", () => {
  it("builds an upward-opening half-pipe when laid flat", () => {
    const length = 10;
    const geometry = createGutterGeometry(length);
    const position = geometry.attributes.position!;
    const values = position.array;
    const min = { x: Infinity, y: Infinity, z: Infinity };
    const max = { x: -Infinity, y: -Infinity, z: -Infinity };
    for (let index = 0; index < values.length; index += 3) {
      min.x = Math.min(min.x, values[index]!);
      min.y = Math.min(min.y, values[index + 1]!);
      min.z = Math.min(min.z, values[index + 2]!);
      max.x = Math.max(max.x, values[index]!);
      max.y = Math.max(max.y, values[index + 1]!);
      max.z = Math.max(max.z, values[index + 2]!);
    }
    const radius = GUTTER_WIDTH / 2;

    // The cross-section spans the full gutter width...
    expect(min.x).toBeCloseTo(-radius, 2);
    expect(max.x).toBeCloseTo(radius, 2);
    // ...but only one half of the circle. Local +Z maps to world -Y under
    // rotation.x = π/2, so this is the trough half of the shell.
    expect(min.z).toBeGreaterThanOrEqual(-1e-6);
    expect(max.z).toBeCloseTo(radius, 2);
    expect(min.y).toBeCloseTo(-length / 2, 3);
    expect(max.y).toBeCloseTo(length / 2, 3);

    geometry.dispose();
  });
});
