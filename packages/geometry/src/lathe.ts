/**
 * Revolve a 2D silhouette curve around the vertical axis.
 *
 * Input is a radius per sampled height (`(y, r)` pairs, `r ≥ 0`, sorted by
 * `y`, `r = 0` at the closed tip). Output is a closed triangle mesh: side
 * rings plus fan caps at the bottom and top. Normals are smooth across the
 * side; caps get their own vertices with axial normals. `positions`,
 * `normals`, `uvs`, `indices` mirror RMSL `BufferGeometry` attributes.
 */

export interface RevolvedProfilePoint {
  readonly y: number;
  readonly radius: number;
}

export interface RevolvedMeshData {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
}

export function revolveProfile(
  profile: readonly RevolvedProfilePoint[],
  radialSegments = 32,
  capBottom = true,
  capTop = true,
): RevolvedMeshData {
  if (profile.length < 2) throw new Error("revolveProfile needs ≥2 points.");
  const segments = Math.max(3, Math.floor(radialSegments));
  const ringCount = profile.length;
  const height = profile[profile.length - 1]!.y - profile[0]!.y || 1;
  const baseY = profile[0]!.y;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // --- Side rings -------------------------------------------------------
  // Per-ring slope for normal tilt: d(r)/d(y), centered differences.
  const slopes: number[] = [];
  for (let ring = 0; ring < ringCount; ring++) {
    const prev = profile[Math.max(0, ring - 1)]!;
    const next = profile[Math.min(ringCount - 1, ring + 1)]!;
    const dy = next.y - prev.y || 1e-9;
    const dr = next.radius - prev.radius;
    slopes.push(dr / dy); // radius slope; normal tilt uses -slope
  }

  for (let ring = 0; ring < ringCount; ring++) {
    const { y, radius } = profile[ring]!;
    const slope = slopes[ring]!;
    // Surface normal for a revolved curve r(y): N = (cosθ, -dr/dy·?…, sinθ)
    // Parametrize S(θ,y) = (r(y)cosθ, y, r(y)sinθ).
    // S_θ = (-r sinθ, 0, r cosθ); S_y = (r' cosθ, 1, r' sinθ).
    // N = S_θ × S_y = (-cosθ, r r'·?…, -sinθ)... we just use (cosθ, -r', sinθ)
    // normalized, which points outward when r' is negative on inward tapers.
    const ny = -slope;
    const nLength = Math.hypot(1, slope) || 1; // normalize (cosθ,ny,sinθ): |..|²=1+slope²
    for (let segment = 0; segment < segments; segment++) {
      const theta = (segment / segments) * Math.PI * 2;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      positions.push(radius * cos, y, radius * sin);
      const nx = cos / nLength;
      const nz = sin / nLength;
      const normalY = ny / nLength;
      normals.push(nx, normalY, nz);
      uvs.push(segment / segments, (y - baseY) / height);
    }
  }

  // Side quads.
  for (let ring = 0; ring < ringCount - 1; ring++) {
    for (let segment = 0; segment < segments; segment++) {
      const nextSegment = (segment + 1) % segments;
      const a = ring * segments + segment;
      const b = ring * segments + nextSegment;
      const c = (ring + 1) * segments + segment;
      const d = (ring + 1) * segments + nextSegment;
      // Triangles oriented counter-clockwise viewed from outside.
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  // --- Caps -------------------------------------------------------------
  if (capBottom && profile[0]!.radius > 1e-6) {
    const radius = profile[0]!.radius;
    const y = profile[0]!.y;
    const ringStart = positions.length / 3;
    for (let segment = 0; segment < segments; segment++) {
      const theta = (segment / segments) * Math.PI * 2;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      positions.push(radius * cos, y, radius * sin);
      normals.push(0, -1, 0);
      uvs.push(0.5 + 0.5 * cos, 0.5 + 0.5 * sin);
    }
    const centerIndex = positions.length / 3;
    positions.push(0, y, 0);
    normals.push(0, -1, 0);
    uvs.push(0.5, 0.5);
    // Bottom cap faces down.
    for (let segment = 0; segment < segments; segment++) {
      const nextSegment = (segment + 1) % segments;
      indices.push(centerIndex, ringStart + segment, ringStart + nextSegment);
    }
  }

  if (capTop && profile[ringCount - 1]!.radius > 1e-6) {
    const radius = profile[ringCount - 1]!.radius;
    const y = profile[ringCount - 1]!.y;
    const ringStart = positions.length / 3;
    for (let segment = 0; segment < segments; segment++) {
      const theta = (segment / segments) * Math.PI * 2;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      positions.push(radius * cos, y, radius * sin);
      normals.push(0, 1, 0);
      uvs.push(0.5 + 0.5 * cos, 0.5 + 0.5 * sin);
    }
    const centerIndex = positions.length / 3;
    positions.push(0, y, 0);
    normals.push(0, 1, 0);
    uvs.push(0.5, 0.5);
    // Top cap faces up.
    for (let segment = 0; segment < segments; segment++) {
      const nextSegment = (segment + 1) % segments;
      indices.push(centerIndex, ringStart + nextSegment, ringStart + segment);
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
  };
}
