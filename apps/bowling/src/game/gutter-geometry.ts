import { CylinderGeometry } from "@random-mesh/rmsl/scene";
import { GUTTER_WIDTH } from "./physics-world";

/**
 * A half-pipe gutter shell whose axis runs along Z and whose concave side
 * faces up. The mesh is rotated flat by the caller (`rotation.x = π/2`), so
 * the generated half must be the bottom one: theta from -π/2 to +π/2 puts the
 * open edges at ±X and the trough at -Y after that rotation.
 */
export function createGutterGeometry(length: number): CylinderGeometry {
  return new CylinderGeometry(
    GUTTER_WIDTH / 2,
    GUTTER_WIDTH / 2,
    length,
    24,
    1,
    true,
    -Math.PI / 2,
    Math.PI,
  );
}
