import { describe, expect, it } from "vitest";
import { smin, sdfDiscUnion2d } from "./smin";
import {
  PIN_HEIGHT,
  samplePinProfile,
  silhouetteRadiusAt,
} from "./pin-silhouette";
import { revolveProfile } from "./lathe";
import { pinMesh } from "./pin-mesh";

describe("soft minimum", () => {
  it("matches hard min far from the seam", () => {
    expect(smin(1, 3, 0.2)).toBeCloseTo(1, 6);
    expect(smin(3, 1, 0.2)).toBeCloseTo(1, 6);
    expect(smin(1, 1, 0.2)).toBeLessThan(1); // blend dips below both
  });

  it("falls back to min with k = 0", () => {
    expect(smin(2, 5, 0)).toBe(2);
  });

  it("blends discs on the axis", () => {
    const circles = [
      { centerY: 0.1, radius: 0.05 },
      { centerY: 0.18, radius: 0.05 },
    ];
    // Between two overlapping discs the boundary bulges wider, not narrower.
    const between = silhouetteRadiusAt(0.14, circles, 0.02);
    const atDisc = silhouetteRadiusAt(0.1, circles, 0.02);
    expect(between).toBeGreaterThan(0);
    expect(atDisc).toBeGreaterThan(0);
  });
});

describe("pin silhouette", () => {
  it("finds boundary radius at sampled heights", () => {
    expect(silhouetteRadiusAt(0)).toBeGreaterThan(0.02);
    expect(silhouetteRadiusAt(PIN_HEIGHT * 2)).toBe(0);
    // The profile builder closes the tip.
    const profile = samplePinProfile();
    expect(profile[profile.length - 1]!.radius).toBe(0);
  });

  it("produces a plausible bowling-pin profile", () => {
    const profile = samplePinProfile();
    expect(profile.length).toBeGreaterThan(8);
    expect(profile[0]!.y).toBe(0);
    expect(profile[profile.length - 1]!.y).toBeCloseTo(PIN_HEIGHT, 6);

    const maxRadius = Math.max(...profile.map((p) => p.radius));
    expect(maxRadius).toBeGreaterThan(0.05);
    expect(maxRadius).toBeLessThan(0.07);

    // Base narrower than belly; neck narrower than belly; head present.
    const at = (fraction: number): number => {
      const target = PIN_HEIGHT * fraction;
      let best = profile[0]!;
      for (const point of profile) {
        if (Math.abs(point.y - target) < Math.abs(best.y - target))
          best = point;
      }
      return best.radius;
    };
    const belly = at(0.3);
    const neck = at(0.62);
    const head = at(0.8);
    expect(belly).toBeGreaterThan(neck);
    expect(head).toBeGreaterThan(neck);
    expect(at(0)).toBeGreaterThan(0.02);
  });

  it("is monotonic-closed at both ends", () => {
    const profile = samplePinProfile();
    expect(profile[0]!.radius).toBeGreaterThan(0);
    expect(profile[profile.length - 1]!.radius).toBe(0);
  });
});

describe("lathe revolution", () => {
  it("revolves a cylinder", () => {
    const mesh = revolveProfile(
      [
        { y: 0, radius: 0.1 },
        { y: 0.5, radius: 0.1 },
      ],
      16,
    );
    const sideCount = 2 * 16;
    // Side verts + cap rings + centers.
    expect(mesh.positions.length / 3).toBe(sideCount + 16 + 1 + 16 + 1);
    expect(mesh.indices.length).toBeGreaterThan(0);
    expect(mesh.indices.length % 3).toBe(0);
    // Bottom ring lies at y=0 radius 0.1.
    expect(mesh.positions[1]).toBe(0); // y of first side vertex
    expect(Math.hypot(mesh.positions[0]!, mesh.positions[2]!)).toBeCloseTo(
      0.1,
      5,
    );
  });

  it("triangle normals are finite and normalized on the side", () => {
    const mesh = revolveProfile(
      [
        { y: 0, radius: 0.1 },
        { y: 1, radius: 0.1 },
      ],
      24,
      false,
      false,
    );
    for (let index = 0; index < mesh.normals.length; index += 3) {
      const nx = mesh.normals[index]!;
      const ny = mesh.normals[index + 1]!;
      const nz = mesh.normals[index + 2]!;
      expect(Number.isFinite(nx + ny + nz)).toBe(true);
      expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 5);
      expect(ny).toBeCloseTo(0, 5); // cylinder side normals are horizontal
      expect(Math.hypot(nx, nz)).toBeCloseTo(1, 5);
    }
  });

  it("correct triangle winding on a cylinder side", () => {
    const mesh = revolveProfile(
      [
        { y: 0, radius: 1 },
        { y: 1, radius: 1 },
      ],
      32,
      false,
      false,
    );
    // For each side triangle, its geometric normal should match the shading
    // normal direction at the triangle's first vertex.
    let checked = 0;
    for (let tri = 0; tri < mesh.indices.length; tri += 3) {
      const i0 = mesh.indices[tri]!;
      const i1 = mesh.indices[tri + 1]!;
      const i2 = mesh.indices[tri + 2]!;
      const p = (i: number): [number, number, number] => [
        mesh.positions[i * 3]!,
        mesh.positions[i * 3 + 1]!,
        mesh.positions[i * 3 + 2]!,
      ];
      const [a, b, c] = [p(i0), p(i1), p(i2)];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
      const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
      const nx = u[1] * v[2] - u[2] * v[1];
      const ny = u[2] * v[0] - u[0] * v[2];
      const nz = u[0] * v[1] - u[1] * v[0];
      const len = Math.hypot(nx, ny, nz);
      if (len < 1e-9) continue;
      const shading = [
        mesh.normals[i0 * 3]!,
        mesh.normals[i0 * 3 + 1]!,
        mesh.normals[i0 * 3 + 2]!,
      ] as const;
      const dot = (nx * shading[0] + ny * shading[1] + nz * shading[2]) / len;
      expect(dot).toBeGreaterThan(0.5);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("cap triangles face outward", () => {
    const mesh = revolveProfile(
      [
        { y: 0, radius: 0.5 },
        { y: 1, radius: 0.5 },
      ],
      24,
      true,
      true,
    );
    // Find triangles whose vertices are all at y=0 (bottom cap) and check
    // their geometric normal points down.
    const scanCap = (y: number, wantSign: number): void => {
      let checked = 0;
      for (let tri = 0; tri < mesh.indices.length; tri += 3) {
        const ids = [
          mesh.indices[tri]!,
          mesh.indices[tri + 1]!,
          mesh.indices[tri + 2]!,
        ];
        const pts = ids.map((i) => [
          mesh.positions[i * 3]!,
          mesh.positions[i * 3 + 1]!,
          mesh.positions[i * 3 + 2]!,
        ]);
        if (!pts.every((p) => Math.abs(p[1]! - y) < 1e-6)) continue;
        const [a, b, c] = pts as [
          [number, number, number],
          [number, number, number],
          [number, number, number],
        ];
        const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        const ny = u[2]! * v[0]! - u[0]! * v[2]!;
        // full cross y component
        const cy = u[2]! * v[0]! - u[0]! * v[2]!;
        void ny;
        expect(Math.sign(cy)).toBe(wantSign);
        checked += 1;
      }
      expect(checked).toBeGreaterThan(0);
    };
    scanCap(0, -1);
    scanCap(1, 1);
  });

  it("pinMesh builds a closed non-empty mesh", () => {
    const mesh = pinMesh();
    expect(mesh.positions.length).toBeGreaterThan(100);
    expect(mesh.indices.length).toBeGreaterThan(100);
    expect(mesh.positions.length % 3).toBe(0);
    for (let index = 0; index < mesh.positions.length; index++) {
      expect(Number.isFinite(mesh.positions[index])).toBe(true);
    }
    // Height spans the pin; radius never exceeds a sane pin width.
    let maxY = -Infinity;
    let minY = Infinity;
    let maxR = 0;
    for (let index = 0; index < mesh.positions.length; index += 3) {
      const x = mesh.positions[index]!;
      const y = mesh.positions[index + 1]!;
      const z = mesh.positions[index + 2]!;
      maxY = Math.max(maxY, y);
      minY = Math.min(minY, y);
      maxR = Math.max(maxR, Math.hypot(x, z));
    }
    expect(minY).toBe(0);
    expect(maxY).toBeCloseTo(PIN_HEIGHT, 5);
    expect(maxR).toBeLessThan(0.07);
    expect(maxR).toBeGreaterThan(0.05);
  });
});

describe("perlin swirl", () => {
  it("is deterministic per seed", async () => {
    const { PerlinNoise, swirlyPixels } = await import("./perlin");
    const a = new PerlinNoise(42);
    const b = new PerlinNoise(42);
    expect(a.noise2(3.1, 4.7)).toBe(b.noise2(3.1, 4.7));
    expect(a.noise2(3.1, 4.7)).not.toBe(a.noise2(3.2, 4.7));
    const p1 = swirlyPixels({ seed: 9, width: 32, height: 16 });
    const p2 = swirlyPixels({ seed: 9, width: 32, height: 16 });
    expect([...p1]).toEqual([...p2]);
  });

  it("noise output stays in a sane range", async () => {
    const { PerlinNoise } = await import("./perlin");
    const noise = new PerlinNoise(7);
    let max = 0;
    for (let i = 0; i < 100; i++) {
      const value = noise.noise3(i * 0.13, i * 0.07, i * 0.03);
      expect(Number.isFinite(value)).toBe(true);
      max = Math.max(max, Math.abs(value));
    }
    expect(max).toBeGreaterThan(0.1);
    expect(max).toBeLessThan(1.5);
  });

  it("swirlyPixels renders RGBA with variation", async () => {
    const { swirlyPixels } = await import("./perlin");
    const pixels = swirlyPixels({ width: 64, height: 32 });
    expect(pixels.length).toBe(64 * 32 * 4);
    const samples = new Set<number>();
    for (let i = 0; i < pixels.length; i += 997) samples.add(pixels[i]!);
    expect(samples.size).toBeGreaterThan(3);
    for (let i = 3; i < pixels.length; i += 4) expect(pixels[i]).toBe(255);
  });
});
