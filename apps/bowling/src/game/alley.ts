/**
 * Neon Lanes — the room.
 *
 * Ten tournament lanes share a dark, glossy alley: warm wood boards under
 * cold neon, masked pin decks with glowing lane numbers, a pin setter over
 * every deck, a pit behind the pins, and a double-sided ball return between
 * each pair of lanes. The fifth lane is the playable one; the rest are
 * dressing.
 *
 * Everything is procedural (no external models or image assets). Repeated
 * details — deck spots, dressing pins, ceiling fixtures and the ball returns —
 * are drawn with instancing so ten lanes still cost only a few draw calls.
 */

import {
  AmbientLight,
  BoxGeometry,
  BufferGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DataTexture,
  DirectionalLight,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  PointLight,
  SphereGeometry,
  Texture,
  type Material,
} from "@random-mesh/rmsl/scene";
import { texture, uv } from "@random-mesh/rmsl";
import { PIN_HEIGHT, PIN_SPOTS } from "@ar-bowling/engine";
import { createPinGeometry, createPinMaterial } from "./pin-render";
import { createGutterGeometry } from "./gutter-geometry";
import {
  APPROACH_WOOD_OPTIONS,
  LANE_WOOD_OPTIONS,
  makeSignTexture,
  makeWoodTexture,
} from "./alley-textures";
import {
  ADDRESS_Z,
  APPROACH_LENGTH,
  BACK_WALL_MARGIN,
  GUTTER_OUTER_X,
  GUTTER_WIDTH,
  HEADPIN_DISTANCE,
  LANE_HALF_WIDTH,
  LANE_GAP,
  LANE_PITCH,
  LANE_START,
  LANE_WIDTH,
  PIN_DECK_DEPTH,
  PIN_DECK_END,
} from "./physics-world";

export const NEON = {
  electricBlue: 0x2e7bff,
  neonPink: 0xff2e88,
  violet: 0xa855f7,
  laserYellow: 0xfacc15,
  aqua: 0x22d3ee,
  orange: 0xf97316,
  warmWhite: 0xffe6b0,
} as const;

const LANE_COUNT = 10;
// Lane 5 is the live lane. The bank is built symmetrically, then the whole
// alley group is shifted so this lane sits at x = 0.
const LIVE_LANE_INDEX = 4;
const LANE_CENTRES = Array.from(
  { length: LANE_COUNT },
  (_, index) => (index - (LANE_COUNT - 1) / 2) * LANE_PITCH,
);
const OUTER_LANE = Math.max(...LANE_CENTRES.map(Math.abs));
const BANK_EDGE = OUTER_LANE + GUTTER_OUTER_X;
const WALL_X = BANK_EDGE + 1.05;

/** One shared double-sided ball return between each pair of lanes. */
const BALL_RETURN_CENTRES = Array.from(
  { length: LANE_COUNT / 2 },
  (_, pair) => (LANE_CENTRES[pair * 2]! + LANE_CENTRES[pair * 2 + 1]!) / 2,
);
const HALL_FRONT_Z = LANE_START + 1.1;
const HALL_BACK_Z = PIN_DECK_END - BACK_WALL_MARGIN - 0.5;
const HALL_LENGTH = HALL_FRONT_Z - HALL_BACK_Z;
const HALL_MID_Z = (HALL_FRONT_Z + HALL_BACK_Z) / 2;
const CEILING_Y = 4.55;

const LANE_ACCENTS = [
  NEON.aqua,
  NEON.violet,
  NEON.electricBlue,
  NEON.neonPink,
  NEON.orange,
] as const;

/** Where the bowler stands / ball rests along Z. */
export const BOWLER_Z = ADDRESS_Z + 1.05;

/** Sideways offset of the avatar from the ball, standing on the approach. */
export const BOWLER_OFFSET_X = -0.86;

// ---------------------------------------------------------------------------
// Small mesh helpers
// ---------------------------------------------------------------------------

function box(
  group: Group,
  width: number,
  height: number,
  depth: number,
  material: Material,
  x: number,
  y: number,
  z: number,
): Mesh {
  const mesh = new Mesh(new BoxGeometry(width, height, depth), material);
  mesh.position.set(x, y, z);
  group.add(mesh);
  return mesh;
}

function makePlaneGeometry(width: number, height: number): PlaneGeometry {
  const geometry = new PlaneGeometry(width, height);
  const uv = geometry.getAttribute("uv");
  if (uv !== undefined) {
    // PlaneGeometry writes v upside down; flip it so textures read upright.
    const array = new Float32Array(uv.array);
    for (let index = 0; index < uv.count; index++) {
      array[index * uv.itemSize + 1] = 1 - array[index * uv.itemSize + 1];
    }
    uv.setArray(array);
  }
  return geometry;
}

function plane(
  group: Group,
  width: number,
  height: number,
  material: Material,
  x: number,
  y: number,
  z: number,
  rotationX = 0,
  rotationY = 0,
): Mesh {
  const mesh = new Mesh(makePlaneGeometry(width, height), material);
  mesh.position.set(x, y, z);
  mesh.rotation.x = rotationX;
  mesh.rotation.y = rotationY;
  group.add(mesh);
  return mesh;
}

/**
 * Materials are cached by their specification. RMSL keys its compiled program
 * by material instance, so a fresh `MeshStandardMaterial` per neon strip or
 * metal rail means a fresh shader compile per strip — hundreds of them in this
 * alley. Sharing the ones with identical colour and finish keeps the bank's
 * look while cutting the first-frame compile from minutes to seconds.
 */
const glowCache = new Map<string, MeshBasicMaterial>();
const metalCache = new Map<string, MeshStandardMaterial>();
const darkCache = new Map<string, MeshStandardMaterial>();

function glow(color: number, opacity = 1): MeshBasicMaterial {
  const key = `${color}:${opacity}`;
  const cached = glowCache.get(key);
  if (cached !== undefined) return cached;
  const material = new MeshBasicMaterial({
    color,
    transparent: opacity < 1,
    opacity,
  });
  glowCache.set(key, material);
  return material;
}

function metal(color = 0x1a2232, roughness = 0.35): MeshStandardMaterial {
  const key = `${color}:${roughness}`;
  const cached = metalCache.get(key);
  if (cached !== undefined) return cached;
  const material = new MeshStandardMaterial({
    color,
    roughness,
    metalness: 0.72,
  });
  metalCache.set(key, material);
  return material;
}

function dark(color = 0x090b14, roughness = 0.85): MeshStandardMaterial {
  const key = `${color}:${roughness}`;
  const cached = darkCache.get(key);
  if (cached !== undefined) return cached;
  const material = new MeshStandardMaterial({
    color,
    roughness,
    metalness: 0.15,
  });
  darkCache.set(key, material);
  return material;
}

const smoothstep = (t: number): number => {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
};

// ---------------------------------------------------------------------------
// Pin setter: an overhead machine with an animated sweep rake.
// ---------------------------------------------------------------------------

class PinSetter {
  readonly group = new Group();
  private readonly rake = new Group();
  private readonly carriage = new Group();
  private progress = 1;
  private active = false;

  constructor(
    private readonly centreX: number,
    private readonly accent: number,
  ) {
    this.group.position.x = centreX;
    this.group.name = "pin-setter";

    const frame = metal(0x151b29, 0.4);
    const trim = glow(accent);
    const warm = glow(NEON.warmWhite);

    // Uprights and top beam.
    const postX = LANE_HALF_WIDTH + 0.05;
    box(this.group, 0.08, 3.05, 0.1, frame, -postX, 1.5, PIN_DECK_END - 0.07);
    box(this.group, 0.08, 3.05, 0.1, frame, postX, 1.5, PIN_DECK_END - 0.07);
    box(
      this.group,
      postX * 2 + 0.1,
      0.11,
      0.13,
      frame,
      0,
      3.02,
      PIN_DECK_END - 0.07,
    );
    box(
      this.group,
      postX * 2 - 0.1,
      0.02,
      0.03,
      trim,
      0,
      2.955,
      PIN_DECK_END - 0.02,
    );

    // Carriage that carries the pin gripper down onto the deck.
    const carriageBody = box(
      this.carriage,
      1.0,
      0.26,
      0.3,
      metal(0x20283a, 0.3),
      0,
      0,
      0,
    );
    void carriageBody;
    box(this.carriage, 0.94, 0.02, 0.2, warm, 0, -0.14, 0);
    for (const x of [-0.3, 0, 0.3]) {
      box(this.carriage, 0.07, 0.11, 0.075, metal(0x0d1220, 0.45), x, -0.22, 0);
    }
    this.carriage.position.set(0, 2.3, PIN_DECK_END + 0.12);
    this.group.add(this.carriage);

    // A pair of thin cables from the beam to the carriage.
    const cable = glow(0x9fb4d6, 0.55);
    box(
      this.group,
      0.012,
      0.74,
      0.012,
      cable,
      -0.34,
      2.66,
      PIN_DECK_END + 0.12,
    );
    box(this.group, 0.012, 0.74, 0.012, cable, 0.34, 2.66, PIN_DECK_END + 0.12);

    // Sweep rake. It lives just above the standing pins and slides forward
    // when a rack is swept.
    box(
      this.rake,
      LANE_WIDTH + 0.06,
      0.07,
      0.07,
      metal(0x20293b, 0.35),
      0,
      0,
      0,
    );
    box(this.rake, LANE_WIDTH + 0.05, 0.018, 0.022, trim, 0, 0.045, 0);
    box(this.rake, 0.05, 0.28, 0.07, metal(0x121827, 0.4), -0.58, 0.12, 0);
    box(this.rake, 0.05, 0.28, 0.07, metal(0x121827, 0.4), 0.58, 0.12, 0);
    this.rake.position.set(0, 0.5, PIN_DECK_END - 0.03);
    this.group.add(this.rake);

    // Little status lamps on the beam.
    box(
      this.group,
      0.08,
      0.035,
      0.025,
      glow(0x22ff88),
      -0.65,
      3.13,
      PIN_DECK_END - 0.01,
    );
    box(
      this.group,
      0.08,
      0.035,
      0.025,
      glow(0xff3355),
      0.65,
      3.13,
      PIN_DECK_END - 0.01,
    );
  }

  cycle(): void {
    this.progress = 0;
    this.active = true;
  }

  update(dt: number): void {
    if (!this.active) return;
    this.progress = Math.min(1, this.progress + dt / 2.6);
    const t = this.progress;

    // Rake out (toward bowler/+Z), rake back, carriage down, carriage up.
    let rakeZ = PIN_DECK_END - 0.03;
    let carriageY = 2.3;
    if (t < 0.34) {
      const p = smoothstep(t / 0.34);
      rakeZ = PIN_DECK_END - 0.03 + p * (PIN_DECK_DEPTH + 1.05);
    } else if (t < 0.56) {
      const p = smoothstep((t - 0.34) / 0.22);
      rakeZ = -(HEADPIN_DISTANCE - 1.02) - p * (PIN_DECK_DEPTH + 1.05);
    } else if (t < 0.78) {
      const p = smoothstep((t - 0.56) / 0.22);
      carriageY = 2.3 - p * 0.92;
    } else {
      const p = smoothstep((t - 0.78) / 0.22);
      carriageY = 1.38 + p * 0.92;
    }

    this.rake.position.z = rakeZ;
    this.carriage.position.y = carriageY;
    if (t >= 1) {
      this.active = false;
      this.rake.position.z = PIN_DECK_END - 0.03;
      this.carriage.position.y = 2.3;
    }
  }
}

// ---------------------------------------------------------------------------
// The alley
// ---------------------------------------------------------------------------

export interface AlleyAssets {
  readonly laneWood: DataTexture;
  readonly approachWood: DataTexture;
  readonly pinGeometry: BufferGeometry;
}

export class Alley {
  readonly group = new Group();
  private readonly setter: PinSetter;
  private readonly textures: Texture[] = [];
  private readonly geometries: BufferGeometry[] = [];
  private readonly pinSpotPositions: { x: number; y: number; z: number }[] = [];
  private readonly dressingPinPositions: { x: number; y: number; z: number }[] =
    [];
  private dressingPins: InstancedMesh | undefined;
  private readonly dressingLaneRanges = new Map<number, { start: number; count: number }>();

  constructor(assets?: AlleyAssets) {
    this.group.name = "neon-lanes-alley";
    // The bank is laid out symmetrically; shift it so the live lane (one of
    // the two middle lanes) lines up with the physics lane at x = 0.
    this.group.position.x = LANE_PITCH / 2;
    this.buildLighting();

    const laneWood = assets?.laneWood ?? makeWoodTexture(LANE_WOOD_OPTIONS);
    const approachWood =
      assets?.approachWood ?? makeWoodTexture(APPROACH_WOOD_OPTIONS);
    this.textures.push(laneWood, approachWood);

    const laneMaterial = new MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.34,
      metalness: 0.08,
      // A whisper of self-illumination keeps the boards readable in the dark
      // room without washing the neon out.
      emissive: 0x150a05,
    });
    laneMaterial.colorNode = (builder) =>
      texture(
        builder.sampler("laneWood", () => laneWood),
        uv(),
      ).xyz;
    const approachMaterial = new MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.5,
      metalness: 0.05,
      emissive: 0x0e0806,
    });
    approachMaterial.colorNode = (builder) =>
      texture(
        builder.sampler("approachWood", () => approachWood),
        uv(),
      ).xyz;

    const laneLength = Math.abs(PIN_DECK_END);
    const laneSlab = new BoxGeometry(LANE_WIDTH + 0.05, 0.14, laneLength);
    const gutterGeometry = createGutterGeometry(laneLength);
    const lanePlane = makePlaneGeometry(LANE_WIDTH, laneLength);
    const approachPlane = makePlaneGeometry(
      BANK_EDGE * 2 + 0.6,
      APPROACH_LENGTH + 1.4,
    );
    this.geometries.push(laneSlab, gutterGeometry, lanePlane, approachPlane);

    const slabMaterial = dark(0x120c0b, 0.8);
    const gutterMaterial = new MeshStandardMaterial({
      color: 0x0b0f18,
      roughness: 0.26,
      metalness: 0.82,
    });
    gutterMaterial.side = 2; // DoubleSide: the trough is open

    // Approach floor spans the whole bank, from the hall front to the foul
    // line, so the bowler always has boards underfoot.
    const approachDepth = APPROACH_LENGTH + 1.4;
    const approach = new Mesh(approachPlane, approachMaterial);
    approach.position.set(0, 0.001, -0.15 + approachDepth / 2);
    approach.rotation.x = -Math.PI / 2;
    this.group.add(approach);
    box(
      this.group,
      BANK_EDGE * 2 + 0.6,
      0.14,
      approachDepth,
      slabMaterial,
      0,
      -0.072,
      -0.15 + approachDepth / 2,
    );

    const pinGeometry = assets?.pinGeometry ?? createPinGeometry();
    const pinMaterial = createPinMaterial();
    // The playable pins also use this geometry; the caller owns it then.
    if (assets?.pinGeometry === undefined) this.geometries.push(pinGeometry);

    for (let laneIndex = 0; laneIndex < LANE_CENTRES.length; laneIndex++) {
      const centre = LANE_CENTRES[laneIndex]!;
      const accent = LANE_ACCENTS[laneIndex % LANE_ACCENTS.length]!;
      this.buildLane(
        centre,
        laneIndex,
        accent,
        laneMaterial,
        slabMaterial,
        gutterMaterial,
        laneSlab,
        gutterGeometry,
        lanePlane,
      );
    }

    this.buildPinDressing(pinGeometry, pinMaterial);
    this.buildSeparators();
    this.buildMaskingUnit();
    this.buildSideWalls();
    this.buildCeiling();
    this.buildBallReturns();
    this.buildBackFeature();

    this.setter = new PinSetter(LANE_CENTRES[LIVE_LANE_INDEX]!, NEON.aqua);
    this.group.add(this.setter.group);
  }

  cycleSetter(): void {
    this.setter.cycle();
  }

  update(dt: number): void {
    this.setter.update(dt);
  }

  /** Easter egg: hide static decor pins for a lane so physics pins can take over. */
  hideDressingPinsForLane(laneIndex: number): void {
    const pins = this.dressingPins;
    const range = this.dressingLaneRanges.get(laneIndex);
    if (!pins || !range) return;
    const m = new Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < range.count; i++) {
      pins.setMatrixAt(range.start + i, m);
    }
    pins.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const texture of this.textures) texture.dispose();
    for (const geometry of this.geometries) geometry.dispose();
  }

  /**
   * Adds one InstancedMesh covering every position. The instances never move,
   * so their matrix buffer is uploaded once at build time.
   */
  private addInstances(
    name: string,
    geometry: BufferGeometry,
    material: Material,
    positions: readonly (readonly [number, number, number])[],
    rotationX = 0,
  ): InstancedMesh {
    const mesh = new InstancedMesh(geometry, material, positions.length);
    mesh.name = name;
    const matrix = new Matrix4();
    const rotation = new Matrix4().makeRotationX(rotationX);
    for (let index = 0; index < positions.length; index++) {
      const position = positions[index]!;
      matrix
        .makeTranslation(position[0], position[1], position[2])
        .multiply(rotation);
      mesh.setMatrixAt(index, matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    this.geometries.push(geometry);
    this.group.add(mesh);
    return mesh;
  }

  // ------------------------------------------------------------------
  // Lighting
  // ------------------------------------------------------------------

  private buildLighting(): void {
    this.group.add(new AmbientLight(0x20304f, 0.85));
    const key = new DirectionalLight(0x9fb4ff, 0.5);
    key.position.set(4, 12, -3);
    this.group.add(key);
    const warm = new DirectionalLight(0xffb46e, 0.22);
    warm.position.set(-6, 8, 8);
    this.group.add(warm);

    const points: readonly [number, number, number, number, number, number][] =
      [
        // x, y, z, colour, intensity, distance
        [0, 3.6, 3.2, NEON.warmWhite, 5, 9],
        [0, 3.5, -5.2, 0x9fc4ff, 20, 18],
        [-2.4, 3.3, -9.4, NEON.neonPink, 18, 16],
        [2.4, 3.3, -9.4, NEON.aqua, 18, 16],
        // Broad fills reach the outer lanes in the much wider ten-lane bank.
        [-9.4, 3.4, -5.0, NEON.aqua, 22, 22],
        [9.4, 3.4, -5.0, NEON.neonPink, 22, 22],
        [0, 2.7, PIN_DECK_END + 1.2, NEON.warmWhite, 18, 13],
        [0, 3.0, PIN_DECK_END - 1.8, NEON.violet, 12, 14],
        [1.6, 1.35, 4.6, NEON.electricBlue, 2.4, 6],
      ];
    for (const [x, y, z, colour, intensity, distance] of points) {
      const light = new PointLight(colour, intensity, distance, 1.7);
      light.position.set(x, y, z);
      this.group.add(light);
    }
  }

  // ------------------------------------------------------------------
  // Lanes
  // ------------------------------------------------------------------

  private buildLane(
    centre: number,
    laneIndex: number,
    accent: number,
    laneMaterial: MeshStandardMaterial,
    slabMaterial: MeshStandardMaterial,
    gutterMaterial: MeshStandardMaterial,
    laneSlab: BoxGeometry,
    gutterGeometry: CylinderGeometry,
    lanePlane: PlaneGeometry,
  ): void {
    const lane = new Mesh(laneSlab, slabMaterial);
    lane.position.set(centre, -0.075, PIN_DECK_END / 2);
    this.group.add(lane);

    const surface = new Mesh(lanePlane, laneMaterial);
    surface.position.set(centre, 0.002, PIN_DECK_END / 2);
    surface.rotation.x = -Math.PI / 2;
    this.group.add(surface);

    // Half-pipe gutters.
    for (const side of [-1, 1] as const) {
      const gutter = new Mesh(gutterGeometry, gutterMaterial);
      gutter.position.set(
        centre + side * (LANE_HALF_WIDTH + GUTTER_WIDTH / 2),
        -0.012,
        PIN_DECK_END / 2,
      );
      gutter.rotation.x = Math.PI / 2;
      this.group.add(gutter);
    }

    // Lane markings: foul line, dots, arrows and a lit pin-deck border.
    const inlay = glow(0x9fe7ff, 0.9);
    box(
      this.group,
      LANE_WIDTH,
      0.006,
      0.045,
      glow(NEON.neonPink),
      centre,
      0.008,
      -0.02,
    );
    // Locator dots down the lane.
    for (let index = -2; index <= 2; index++) {
      box(
        this.group,
        0.035,
        0.004,
        0.035,
        inlay,
        centre + index * 0.19,
        0.008,
        -2.15,
      );
    }
    // Aiming arrows.
    for (let index = -3; index <= 3; index++) {
      box(
        this.group,
        0.045,
        0.004,
        0.09,
        inlay,
        centre + index * 0.105,
        0.008,
        -4.65,
      );
    }
    // Run-up locator dots on the approach, behind the foul line.
    for (const z of [1.7, 3.4]) {
      for (let index = -2; index <= 2; index++) {
        box(
          this.group,
          0.032,
          0.004,
          0.032,
          glow(NEON.aqua, 0.5),
          centre + index * 0.185,
          0.008,
          z,
        );
      }
    }

    // Pin deck tint + border.
    const deckTint = new MeshBasicMaterial({
      color: 0x0a0912,
      transparent: true,
      opacity: 0.42,
    });
    const deckPlane = makePlaneGeometry(
      LANE_WIDTH + 0.1,
      PIN_DECK_DEPTH + 0.12,
    );
    const deck = new Mesh(deckPlane, deckTint);
    deck.position.set(
      centre,
      0.004,
      -(HEADPIN_DISTANCE - 0.12 + (PIN_DECK_DEPTH + 0.12) / 2),
    );
    deck.rotation.x = -Math.PI / 2;
    this.group.add(deck);

    const border = glow(accent);
    box(
      this.group,
      LANE_WIDTH + 0.16,
      0.02,
      0.035,
      border,
      centre,
      0.015,
      PIN_DECK_END + 0.02,
    );
    box(
      this.group,
      0.025,
      0.02,
      PIN_DECK_DEPTH + 0.1,
      border,
      centre - LANE_HALF_WIDTH - 0.04,
      0.015,
      -(HEADPIN_DISTANCE + PIN_DECK_DEPTH / 2 - 0.1),
    );
    box(
      this.group,
      0.025,
      0.02,
      PIN_DECK_DEPTH + 0.1,
      border,
      centre + LANE_HALF_WIDTH + 0.04,
      0.015,
      -(HEADPIN_DISTANCE + PIN_DECK_DEPTH / 2 - 0.1),
    );

    // Pin spots and dressing pins are instanced after every lane is built.
    const dressingStart = this.dressingPinPositions.length;
    for (const spot of PIN_SPOTS) {
      this.pinSpotPositions.push({
        x: centre + spot.x,
        y: 0.009,
        z: spot.z,
      });
      if (laneIndex !== LIVE_LANE_INDEX) {
        this.dressingPinPositions.push({
          x: centre + spot.x,
          y: 0,
          z: spot.z,
        });
      }
    }
    if (laneIndex !== LIVE_LANE_INDEX) {
      this.dressingLaneRanges.set(laneIndex, {
        start: dressingStart,
        count: this.dressingPinPositions.length - dressingStart,
      });
    }
  }

  /** One draw call for every deck marker and one for all dressing pins. */
  private buildPinDressing(
    pinGeometry: BufferGeometry,
    pinMaterial: MeshStandardMaterial,
  ): void {
    const spotGeometry = new CircleGeometry(0.055, 18);
    const spotMaterial = glow(0x3e6c94, 0.7);
    this.geometries.push(spotGeometry);
    const spots = new InstancedMesh(
      spotGeometry,
      spotMaterial,
      this.pinSpotPositions.length,
    );
    spots.name = "pin-spots";
    const matrix = new Matrix4();
    const spotRotation = new Matrix4().makeRotationX(-Math.PI / 2);
    for (let index = 0; index < this.pinSpotPositions.length; index++) {
      const position = this.pinSpotPositions[index]!;
      matrix
        .makeTranslation(position.x, position.y, position.z)
        .multiply(spotRotation);
      spots.setMatrixAt(index, matrix);
    }
    spots.instanceMatrix.needsUpdate = true;
    this.group.add(spots);

    const pins = new InstancedMesh(
      pinGeometry,
      pinMaterial,
      this.dressingPinPositions.length,
    );
    pins.name = "dressing-pins";
    for (let index = 0; index < this.dressingPinPositions.length; index++) {
      const position = this.dressingPinPositions[index]!;
      matrix.makeTranslation(position.x, position.y, position.z);
      pins.setMatrixAt(index, matrix);
    }
    pins.instanceMatrix.needsUpdate = true;
    this.group.add(pins);
    this.dressingPins = pins;
  }

  // ------------------------------------------------------------------
  // Structure
  // ------------------------------------------------------------------

  private buildSeparators(): void {
    const rail = metal(0x0e1420, 0.4);
    const count = LANE_CENTRES.length + 1;
    const length = Math.abs(PIN_DECK_END) - 0.05;
    for (let index = 0; index < count; index++) {
      const x = (index - count / 2 + 0.5) * LANE_PITCH;
      const accent = LANE_ACCENTS[index % LANE_ACCENTS.length]!;
      box(this.group, 0.16, 0.09, length, rail, x, 0.045, PIN_DECK_END / 2);
      box(
        this.group,
        0.03,
        0.008,
        length,
        glow(accent),
        x,
        0.094,
        PIN_DECK_END / 2,
      );
    }
  }

  private buildMaskingUnit(): void {
    const backPanel = dark(0x080a12, 0.9);
    const panelMaterial = dark(0x0c101c, 0.8);
    const maskZ = PIN_DECK_END - 0.42;

    for (let index = 0; index < LANE_CENTRES.length; index++) {
      const centre = LANE_CENTRES[index]!;
      const accent = LANE_ACCENTS[index % LANE_ACCENTS.length]!;
      const width = LANE_PITCH - 0.22;
      box(this.group, width, 2.25, 0.14, panelMaterial, centre, 2.24, maskZ);
      box(
        this.group,
        width - 0.06,
        0.025,
        0.17,
        glow(accent),
        centre,
        1.14,
        maskZ,
      );
      box(
        this.group,
        width - 0.06,
        0.025,
        0.17,
        glow(accent, 0.9),
        centre,
        3.35,
        maskZ,
      );
      box(
        this.group,
        0.03,
        2.16,
        0.16,
        glow(accent, 0.75),
        centre - width / 2 + 0.04,
        2.24,
        maskZ,
      );
      box(
        this.group,
        0.03,
        2.16,
        0.16,
        glow(accent, 0.75),
        centre + width / 2 - 0.04,
        2.24,
        maskZ,
      );

      // Lane number in the masking panel. Lane 5 (index 4) is the live lane.
      const number = index + 1;
      const sign = makeSignTexture(String(number), {
        color: `#${accent.toString(16).padStart(6, "0")}`,
        fontSize: 210,
        width: 256,
        height: 256,
        glow: 28,
      });
      if (sign !== null) {
        this.textures.push(sign);
        const signMaterial = new MeshBasicMaterial({
          map: sign,
          side: 2,
        });
        const signMesh = plane(
          this.group,
          0.72,
          0.72,
          signMaterial,
          centre,
          2.3,
          maskZ + 0.075,
        );
        signMesh.scale.x = -1;
      }

      // A warm pin-deck light under each masking unit.
      box(
        this.group,
        0.9,
        0.035,
        0.05,
        glow(NEON.warmWhite),
        centre,
        1.1,
        maskZ + 0.1,
      );
    }

    // The wall behind the pit / under the masking units.
    box(this.group, WALL_X * 2, 5.2, 0.2, backPanel, 0, 2.6, maskZ - 0.8);
    box(
      this.group,
      WALL_X * 2,
      0.18,
      0.26,
      metal(0x131a28, 0.4),
      0,
      4.45,
      maskZ - 0.7,
    );
    // Pit darkness: a low black skirt reads as the drop-off behind the deck.
    box(
      this.group,
      BANK_EDGE * 2,
      0.9,
      0.06,
      dark(0x03050a, 1),
      0,
      -0.55,
      PIN_DECK_END - 0.06,
    );
  }

  private buildSideWalls(): void {
    const wallMaterial = dark(0x080a12, 0.92);
    const panelMaterial = dark(0x101626, 0.72);
    for (const side of [-1, 1] as const) {
      box(
        this.group,
        0.2,
        4.8,
        HALL_LENGTH,
        wallMaterial,
        side * WALL_X,
        2.35,
        HALL_MID_Z,
      );
      // Two long neon rivers down each wall.
      box(
        this.group,
        0.035,
        0.035,
        HALL_LENGTH - 0.5,
        glow(side < 0 ? NEON.electricBlue : NEON.neonPink),
        side * (WALL_X - 0.11),
        1.15,
        HALL_MID_Z,
      );
      box(
        this.group,
        0.035,
        0.035,
        HALL_LENGTH - 0.5,
        glow(side < 0 ? NEON.violet : NEON.aqua),
        side * (WALL_X - 0.11),
        2.85,
        HALL_MID_Z,
      );

      // Acoustic / sponsor panels break up the long black wall.
      for (let z = HALL_FRONT_Z - 2; z > HALL_BACK_Z + 1; z -= 4.1) {
        const accent =
          LANE_ACCENTS[Math.abs(Math.round(z)) % LANE_ACCENTS.length]!;
        box(
          this.group,
          0.06,
          1.15,
          0.95,
          panelMaterial,
          side * (WALL_X - 0.12),
          1.72,
          z,
        );
        box(
          this.group,
          0.04,
          0.03,
          0.85,
          glow(accent, 0.9),
          side * (WALL_X - 0.16),
          2.28,
          z,
        );
        box(
          this.group,
          0.04,
          0.03,
          0.85,
          glow(accent, 0.55),
          side * (WALL_X - 0.16),
          1.16,
          z,
        );
      }

      // Vertical neon pylons at the far end.
      for (const z of [PIN_DECK_END - 1.4, PIN_DECK_END - 3.0]) {
        const pylon = new Mesh(
          new CylinderGeometry(0.045, 0.045, 3.4, 10),
          glow(side < 0 ? NEON.aqua : NEON.neonPink),
        );
        pylon.position.set(side * (WALL_X - 0.18), 1.8, z);
        this.group.add(pylon);
      }
    }
  }

  private buildCeiling(): void {
    const ceiling = dark(0x05070d, 1);
    box(
      this.group,
      WALL_X * 2 + 0.4,
      0.18,
      HALL_LENGTH,
      ceiling,
      0,
      CEILING_Y,
      HALL_MID_Z,
    );

    const beamPositions: [number, number, number][] = [];
    for (let z = HALL_FRONT_Z - 2; z > HALL_BACK_Z; z -= 4.0) {
      beamPositions.push([0, CEILING_Y - 0.12, z]);
    }
    this.addInstances(
      "ceiling-beams",
      new BoxGeometry(WALL_X * 2, 0.16, 0.12),
      metal(0x0d1220, 0.55),
      beamPositions,
    );

    // Hanging fixtures over every lane, with glowing diffusers. Warm tubes sit
    // over the pin decks; cooler tubes light the rest of the run.
    const housingPositions: [number, number, number][] = [];
    const warmPositions: [number, number, number][] = [];
    const coolPositions: [number, number, number][] = [];
    for (const centre of LANE_CENTRES) {
      for (const z of [-1.6, -7.4, -13.2, PIN_DECK_END + 2.4]) {
        housingPositions.push([centre, CEILING_Y - 0.42, z]);
        const target =
          Math.abs(z - PIN_DECK_END) < 3 ? warmPositions : coolPositions;
        target.push([centre, CEILING_Y - 0.47, z]);
      }
    }
    this.addInstances(
      "ceiling-housings",
      new BoxGeometry(0.78, 0.09, 0.34),
      metal(0x111827, 0.45),
      housingPositions,
    );
    this.addInstances(
      "ceiling-warm-tubes",
      new BoxGeometry(0.68, 0.025, 0.26),
      glow(NEON.warmWhite, 0.92),
      warmPositions,
    );
    this.addInstances(
      "ceiling-cool-tubes",
      new BoxGeometry(0.68, 0.025, 0.26),
      glow(0xd9e6ff, 0.92),
      coolPositions,
    );
  }

  /**
   * One double-sided return between each pair of lanes. The whole bank is
   * instanced: five bases, ten trays and hoods, twenty balls. A player on
   * either lane draws from the tray on their side.
   */
  private buildBallReturns(): void {
    const z = 2.3;
    const railOffset = 0.37;
    const basePositions: [number, number, number][] = [];
    const trayPositions: [number, number, number][] = [];
    const accentPositions: [number, number, number][] = [];
    const dividerPositions: [number, number, number][] = [];
    const dividerGlowPositions: [number, number, number][] = [];
    const hoodPositions: [number, number, number][] = [];
    const hoodGlowPositions: [number, number, number][] = [];
    const mouthPositions: [number, number, number][] = [];
    const ballPositions: [number, number, number][] = [];

    for (const centre of BALL_RETURN_CENTRES) {
      basePositions.push([centre, 0.2, z]);
      dividerPositions.push([centre, 0.5, z]);
      dividerGlowPositions.push([centre, 0.67, z]);
      for (const side of [-1, 1] as const) {
        const railX = centre + side * railOffset;
        trayPositions.push([railX, 0.55, z]);
        accentPositions.push([railX, 0.49, z]);
        hoodPositions.push([railX, 0.86, z + 1.05]);
        hoodGlowPositions.push([railX, 0.8, z + 1.06]);
        mouthPositions.push([railX, 0.9, z + 1.34]);
        for (let index = 0; index < 2; index++) {
          ballPositions.push([railX, 0.7, z + 0.45 - index * 0.55]);
        }
      }
    }

    this.addInstances(
      "ball-return-bases",
      new BoxGeometry(1.16, 0.28, 1.5),
      metal(0x111a29, 0.28),
      basePositions,
    );
    this.addInstances(
      "ball-return-trays",
      new BoxGeometry(0.42, 0.08, 1.62),
      metal(0x6e829e, 0.18),
      trayPositions,
    );
    this.addInstances(
      "ball-return-accents",
      new BoxGeometry(0.44, 0.035, 1.6),
      glow(NEON.aqua),
      accentPositions,
    );
    this.addInstances(
      "ball-return-dividers",
      new BoxGeometry(0.12, 0.3, 1.55),
      metal(0x0b1220, 0.4),
      dividerPositions,
    );
    this.addInstances(
      "ball-return-divider-glow",
      new BoxGeometry(0.05, 0.03, 1.5),
      glow(NEON.neonPink),
      dividerGlowPositions,
    );
    this.addInstances(
      "ball-return-hoods",
      new BoxGeometry(0.48, 0.45, 0.6),
      metal(0x0d1420, 0.35),
      hoodPositions,
    );
    this.addInstances(
      "ball-return-hood-glow",
      new BoxGeometry(0.4, 0.035, 0.5),
      glow(NEON.neonPink),
      hoodGlowPositions,
    );
    this.addInstances(
      "ball-return-mouths",
      new BoxGeometry(0.28, 0.18, 0.04),
      glow(NEON.warmWhite),
      mouthPositions,
    );

    const balls = this.addInstances(
      "ball-return-balls",
      new SphereGeometry(0.109, 24, 16),
      new MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.22,
        metalness: 0.35,
      }),
      ballPositions,
    );
    const palette = [
      NEON.electricBlue,
      NEON.neonPink,
      NEON.laserYellow,
      NEON.violet,
    ] as const;
    for (let index = 0; index < ballPositions.length; index++) {
      balls.setColorAt(index, new Color(palette[index % palette.length]!));
    }
    if (balls.instanceColor !== null) {
      balls.instanceColor.needsUpdate = true;
    }
  }

  private buildBackFeature(): void {
    // A big neon sign on the back wall above the masking units.
    const sign = makeSignTexture("NEON LANES", {
      color: "#2e7bff",
      width: 1024,
      height: 256,
      fontSize: 148,
      glow: 42,
    });
    if (sign !== null) {
      this.textures.push(sign);
      const material = new MeshBasicMaterial({
        map: sign,
        side: 2,
      });
      const signMesh = plane(
        this.group,
        5.6,
        1.4,
        material,
        0,
        3.95,
        PIN_DECK_END - BACK_WALL_MARGIN - 0.52,
      );
      signMesh.scale.x = -1;
    }

    // Neon arches flanking the sign.
    for (const side of [-1, 1] as const) {
      const ring = new Mesh(
        new CylinderGeometry(0.025, 0.025, 2.1, 8),
        glow(side < 0 ? NEON.neonPink : NEON.aqua),
      );
      ring.position.set(
        side * 3.25,
        3.3,
        PIN_DECK_END - BACK_WALL_MARGIN - 0.5,
      );
      this.group.add(ring);
    }
  }
}

/** Build the alley dressing. */
export function buildAlley(assets?: AlleyAssets): Alley {
  return new Alley(assets);
}
