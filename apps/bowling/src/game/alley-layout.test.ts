// @vitest-environment node
import { describe, expect, it } from "vitest";
import { InstancedMesh } from "@random-mesh/rmsl/scene";
import { buildAlley } from "./alley";

/**
 * The dressing lanes are pure geometry, so the whole alley can be built in a
 * node test without a canvas. This guards the ten-lane layout and the
 * instancing that keeps its draw calls constant.
 */
describe("ten-lane alley layout", () => {
  it("instances one double-sided return between each pair of lanes", () => {
    const alley = buildAlley();
    const counts = new Map<string, number>();
    for (const child of alley.group.children) {
      if (child instanceof InstancedMesh) counts.set(child.name, child.count);
    }

    // Five machines, each with two trays, hoods and four balls.
    expect(counts.get("ball-return-bases")).toBe(5);
    expect(counts.get("ball-return-trays")).toBe(10);
    expect(counts.get("ball-return-hoods")).toBe(10);
    expect(counts.get("ball-return-balls")).toBe(20);

    // Ten pin decks: spots on every lane, dressing pins on the nine others.
    expect(counts.get("pin-spots")).toBe(100);
    expect(counts.get("dressing-pins")).toBe(90);

    // Four ceiling fixtures per lane.
    expect(counts.get("ceiling-housings")).toBe(40);

    alley.dispose();
  });
});
