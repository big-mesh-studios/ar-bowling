/**
 * Rapier physics for Neon Lanes.
 *
 * One world: a lane with real half-pipe gutters, a pin deck with kickbacks, a
 * pit behind the deck (so a ball that passes the pins drops out of play
 * instead of falling forever), ten revolved bowling pins, one CCD ball, and
 * optional bumper rails inside both gutters (enabled per active player).
 *
 * Pins are dynamic while rolling; between rolls knocked pins are swept
 * (disabled), standing pins are frozen kinematic, and a full re-rack restores
 * the triangle. Pinfall per roll = pins that were standing at roll start but
 * no longer stand at roll end.
 */

import RAPIER from "@dimforge/rapier3d-deterministic/rapier.js";
import { pinMesh } from "@ar-bowling/geometry";
import { BALL_RADIUS, PIN_SPOTS, PIN_HEIGHT } from "@ar-bowling/engine";

// ---------------------------------------------------------------------------
// Lane constants
// ---------------------------------------------------------------------------
//
// Coordinate convention: foul line at Z = 0, bowler/approach at positive Z,
// pins and ball roll toward negative Z. +X is the bowler's right when
// looking down the lane (so it appears on the right of the screen).

export const LANE_WIDTH = 1.055; // playing-surface width
export const GUTTER_WIDTH = 0.23; // per side
export const GUTTER_DEPTH = 0.115; // radius of the half-pipe trough
export const FOUL_LINE_Z = 0;
export const HEADPIN_DISTANCE = 18.29;
export const PIN_DECK_DEPTH = 0.86;
export const PIN_DECK_END = -(HEADPIN_DISTANCE + PIN_DECK_DEPTH); // far end (negative Z)
export const APPROACH_LENGTH = 7;
export const BACK_WALL_MARGIN = 2.2;
export const PIT_DEPTH = 1.0;

export const LANE_START = APPROACH_LENGTH; // near end (positive Z, behind bowler)
export const ADDRESS_Z = 0.35; // ball starts just behind the foul line
export const BALL_START_Y = BALL_RADIUS;

// Release speeds. The lane bleeds about 0.8 m/s before the pins, so 9.2 m/s
// at release is roughly 19 mph at the head pin: a solid league shot. The low
// end is a gentle recreational roll.
export const MIN_THROW_SPEED = 4.5; // m/s
export const MAX_THROW_SPEED = 9.2;

// Regulation equipment, in metric.
//
// USBC tenpin target: 3 lb 8 oz (1.588 kg), centre of gravity 5.781 in
// (0.14684 m) above the base, and radius of gyration squared 13.90 in²
// (0.008967 m²) about a horizontal axis through the centre of gravity.
export const PIN_MASS = 1.588; // kg
export const PIN_COM_HEIGHT = 0.14684; // m
const PIN_RG_SQUARED_HORIZONTAL = 0.008967; // m²
// The vertical RG is not part of the USBC pin spec (it only measures the
// horizontal axis); a 55 mm effective radius gives a plausible axial inertia.
const PIN_AXIAL_RADIUS = 0.055; // m

// USBC pin coefficient of restitution target is 0.670. Balls have historically
// measured around 0.65–0.75, so match the pin. For a ball-pin or pin-pin
// contact Rapier averages the two values, giving 0.67.
export const PIN_RESTITUTION = 0.67;
export const BALL_RESTITUTION = 0.67;

// A 15 lb ball is the common adult/recreational weight; the legal maximum is
// 16 lb (7.26 kg).
export const BALL_MASS = 6.8; // kg

// Ball damping while it is in play, and a much stronger value once it drops
// into the pit so it stops instead of creeping around and holding the roll
// open until the timeout.
export const BALL_LINEAR_DAMPING = 0.03;
export const BALL_ANGULAR_DAMPING = 0.08;
const BALL_PIT_DAMPING = 4;

export const LANE_HALF_WIDTH = LANE_WIDTH / 2;
export const GUTTER_OUTER_X = LANE_HALF_WIDTH + GUTTER_WIDTH;
export const SHUFFLE_LIMIT = LANE_HALF_WIDTH - BALL_RADIUS - 0.02;
export const AIM_LIMIT = (85 * Math.PI) / 180; // ±85° (wide for bumper fun)

/**
 * Visual pitch between neighbouring lanes: two gutters, a clear walkway, then
 * the next lane. The walkway is deliberately wider than a real centre-to-centre
 * pitch so neighbouring bowlers do not feel crowded.
 */
export const LANE_GAP = 1.3;
export const LANE_PITCH = LANE_WIDTH + GUTTER_WIDTH * 2 + LANE_GAP;

export const LANE_COUNT = 10;
export const LIVE_LANE_INDEX = 4;
/** X offset of a lane from the live/home lane (which is 0). */
export const laneOffsetForIndex = (index: number): number =>
  (index - LIVE_LANE_INDEX) * LANE_PITCH;
export const ALL_LANE_OFFSETS: readonly number[] = Array.from(
  { length: LANE_COUNT },
  (_, index) => laneOffsetForIndex(index),
);

// Bumper rails.
const BUMPER_HEIGHT = 0.085;
const BUMPER_THICKNESS = 0.03;
const BUMPER_LENGTH = Math.abs(PIN_DECK_END) + 1;
const BUMPER_X = LANE_HALF_WIDTH + BUMPER_THICKNESS / 2 + 0.002;

// Pin standing thresholds.
const STANDING_TILT_RAD = 0.24; // ~14°
const STANDING_DISPLACEMENT = 0.14; // meters from original spot
const FALLEN_OFF_PIN_DECK = 0.3;

// Pin damping. Real pins rock on a small base, so light damping leaves them
// visibly wobbling for seconds after a light contact. Angular damping is the
// important one: it bleeds off the rocking that otherwise keeps pins awake.
export const PIN_LINEAR_DAMPING = 0.25;
export const PIN_ANGULAR_DAMPING = 2.0;

// The convex hull's flat base is a poor contact surface in Rapier (contact
// points hop around its rim and feed energy back into the body). A short
// cuboid at the base gives the pin a stable footprint; the hull is lifted to
// sit on top of it. The visual mesh is unaffected.
const PIN_BASE_HEIGHT = 0.012;
// The regulation flat base diameter is 2.031 in (51.6 mm), so half-width
// 25.8 mm. With the real centre of gravity this gives a ~10° tipping angle,
// matching how easily a real pin goes over.
const PIN_BASE_HALF_WIDTH = 0.0258;

// Settle detection.
const SETTLE_SPEED = 0.09;
const SETTLE_ANGULAR = 0.12;
const SETTLE_TIME = 0.45;
const MIN_ROLL_TIME = 0.55;
const MAX_ROLL_TIME = 12;
export const FIXED_DT = 1 / 240;

export interface PinState {
  readonly pinNumber: number;
  readonly origin: { readonly x: number; readonly z: number };
  readonly body: RAPIER.RigidBody;
  readonly colliders: readonly RAPIER.Collider[];
  readonly renderIndex: number;
  enabled: boolean;
}

export interface PinPose {
  readonly pinNumber: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly qx: number;
  readonly qy: number;
  readonly qz: number;
  readonly qw: number;
  readonly standing: boolean;
  readonly enabled: boolean;
}

export interface ContactEvent {
  readonly kind: "pin" | "pin-pin" | "bumper";
  readonly speed: number;
}

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

/** Rotate vector `v` by quaternion `q`. */
function quatRotate(
  q: { x: number; y: number; z: number; w: number },
  v: { x: number; y: number; z: number },
): { x: number; y: number; z: number } {
  const { x, y, z, w } = q;
  const tx = 2 * (y * v.z - z * v.y);
  const ty = 2 * (z * v.x - x * v.z);
  const tz = 2 * (x * v.y - y * v.x);
  return {
    x: v.x + w * tx + (y * tz - z * ty),
    y: v.y + w * ty + (z * tx - x * tz),
    z: v.z + w * tz + (x * ty - y * tx),
  };
}

/** Gutter lip height: just below the lane, so a ball rolls off smoothly. */
const GUTTER_CENTRE_Y = -0.012;

/**
 * Add a faceted half-pipe trough as a run of thin cuboids. A trimesh would
 * work too, but oriented boxes are robust for a fast CCD sphere and produce
 * the same curved run-out the visual gutter shows.
 */
function addGutterColliders(
  world: RAPIER.World,
  body: RAPIER.RigidBody,
  side: -1 | 1,
  zStart: number,
  zEnd: number,
): void {
  const radius = GUTTER_WIDTH / 2;
  const centreX = side * (LANE_HALF_WIDTH + radius);
  const segments = 14;
  const thickness = 0.018;
  const length = Math.abs(zEnd - zStart);
  const centreZ = (zStart + zEnd) / 2;

  for (let index = 0; index < segments; index++) {
    const a = (index / segments) * Math.PI;
    const b = ((index + 1) / segments) * Math.PI;
    // Points on the lower half of the circle. θ = 0 is the outer lip,
    // θ = π is the lip against the lane.
    const ax = centreX + Math.cos(a) * radius;
    const ay = GUTTER_CENTRE_Y - Math.sin(a) * radius;
    const bx = centreX + Math.cos(b) * radius;
    const by = GUTTER_CENTRE_Y - Math.sin(b) * radius;
    const mx = (ax + bx) / 2;
    const my = (ay + by) / 2;
    const dx = bx - ax;
    const dy = by - ay;
    const angle = Math.atan2(dy, dx);
    const facetWidth = Math.hypot(dx, dy) + 0.006;

    const collider = world.createCollider(
      RAPIER.ColliderDesc.cuboid(facetWidth / 2, thickness / 2, length / 2)
        .setTranslation(mx, my, centreZ)
        .setRotation({
          x: 0,
          y: 0,
          z: Math.sin(angle / 2),
          w: Math.cos(angle / 2),
        })
        .setFriction(0.18)
        .setRestitution(0.02)
        .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min),
      body,
    );
    void collider;
  }
}

// ---------------------------------------------------------------------------

export class BowlingPhysics {
  readonly world: RAPIER.World;
  readonly ballBody: RAPIER.RigidBody;
  readonly ballCollider: RAPIER.Collider;
  readonly pins: PinState[];
  /** Pins for other visual lanes, keyed by lane X offset. Easter-egg only. */
  readonly extraLanePins = new Map<number, PinState[]>();
  readonly bumperLeft: RAPIER.Collider;
  readonly bumperRight: RAPIER.Collider;
  private readonly ground: RAPIER.RigidBody;
  private readonly builtExtraLanes = new Set<number>();

  private readonly eventQueue: RAPIER.EventQueue;
  private readonly pinHandles = new Set<number>();
  private readonly bumperHandles = new Set<number>();
  private readonly contactEvents: ContactEvent[] = [];

  private rollActive = false;
  private rollStartedAt = 0;
  private ballPitDamped = false;
  private standingBeforeCount = PIN_SPOTS.length;
  private stillFor = 0;
  private accumulator = 0;
  private elapsedTotal = 0;
  private disposed = false;
  lastSettleReason = "";
  lastRollTime = 0;

  constructor() {
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = FIXED_DT;
    this.eventQueue = new RAPIER.EventQueue(true);

    const laneStart = LANE_START;
    const laneEnd = PIN_DECK_END;
    const length = laneStart - laneEnd;
    const lengthCentre = (laneStart + laneEnd) / 2;
    const totalHalfWidth = LANE_HALF_WIDTH + GUTTER_WIDTH;

    const ground = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.ground = ground;

    // Playing surface + approach. The lane ends at the pin deck; beyond it is
    // the pit, so a ball that passes the head pin falls out of play.
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(LANE_HALF_WIDTH, 0.05, length / 2)
        .setTranslation(0, -0.05, lengthCentre)
        .setFriction(0.55)
        .setRestitution(0.02)
        // The ball and pins are lively; the lane must not be. Min keeps the
        // lane's own low restitution instead of averaging it with the ball's.
        .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min),
      ground,
    );

    // Half-pipe gutters, one per side, running the full lane.
    addGutterColliders(this.world, ground, -1, 0, PIN_DECK_END);
    addGutterColliders(this.world, ground, 1, 0, PIN_DECK_END);

    // Low outer walls keep a gutter ball inside the trough run-out.
    for (const side of [-1, 1] as const) {
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(0.02, 0.09, length / 2)
          .setTranslation(side * (totalHalfWidth + 0.02), 0.07, lengthCentre)
          .setFriction(0.4)
          .setRestitution(0.12)
          .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min),
        ground,
      );
    }

    // Kickbacks alongside the pin deck funnel pins back toward the deck.
    const kickbackStart = -(HEADPIN_DISTANCE - 0.55);
    for (const side of [-1, 1] as const) {
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(
          0.025,
          0.24,
          Math.abs(PIN_DECK_END - kickbackStart) / 2,
        )
          .setTranslation(
            side * (LANE_HALF_WIDTH + 0.03),
            0.24,
            (kickbackStart + PIN_DECK_END) / 2,
          )
          .setFriction(0.35)
          .setRestitution(0.38)
          .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min),
        ground,
      );
    }

    // Pit behind the deck: a floor, side walls and a back wall. Anything that
    // leaves the deck drops in and settles here.
    const pitStart = PIN_DECK_END;
    const pitEnd = PIN_DECK_END - BACK_WALL_MARGIN;
    const pitCentreZ = (pitStart + pitEnd) / 2;
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(
        totalHalfWidth,
        0.05,
        Math.abs(pitEnd - pitStart) / 2,
      )
        .setTranslation(0, -PIT_DEPTH - 0.05, pitCentreZ)
        .setFriction(0.5)
        .setRestitution(0.02)
        .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min),
      ground,
    );
    for (const side of [-1, 1] as const) {
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(
          0.04,
          PIT_DEPTH / 2 + 0.15,
          Math.abs(pitEnd - pitStart) / 2,
        )
          .setTranslation(
            side * (totalHalfWidth + 0.04),
            -PIT_DEPTH / 2 + 0.08,
            pitCentreZ,
          )
          .setFriction(0.4)
          .setRestitution(0.1)
          .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min),
        ground,
      );
    }
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(totalHalfWidth, PIT_DEPTH / 2 + 0.15, 0.06)
        .setTranslation(0, -PIT_DEPTH / 2 + 0.08, pitEnd)
        .setFriction(0.4)
        .setRestitution(0.08)
        .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min),
      ground,
    );


    // Static gap bridges so a lofted ball can cross between lanes (easter egg).
    // Static only: no per-frame physics cost.
    for (let i = 0; i < ALL_LANE_OFFSETS.length - 1; i++) {
      const a = ALL_LANE_OFFSETS[i]!;
      const b = ALL_LANE_OFFSETS[i + 1]!;
      const left = a + LANE_HALF_WIDTH + GUTTER_WIDTH;
      const right = b - (LANE_HALF_WIDTH + GUTTER_WIDTH);
      const w = right - left;
      if (w <= 0) continue;
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(w / 2, 0.05, length / 2)
          .setTranslation((left + right) / 2, -0.05, lengthCentre)
          .setFriction(0.5)
          .setRestitution(0.02)
          .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min),
        ground,
      );
    }

    // Bumpers inside both gutters, full length, disabled by default.
    const bumperCentreZ = PIN_DECK_END / 2;
    this.bumperLeft = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(
        BUMPER_THICKNESS / 2,
        BUMPER_HEIGHT / 2,
        BUMPER_LENGTH / 2,
      )
        .setTranslation(-BUMPER_X, BUMPER_HEIGHT / 2, bumperCentreZ)
        .setFriction(0.02)
        .setRestitution(0.9)
        .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
        .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max)
        .setEnabled(false)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      ground,
    );
    this.bumperRight = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(
        BUMPER_THICKNESS / 2,
        BUMPER_HEIGHT / 2,
        BUMPER_LENGTH / 2,
      )
        .setTranslation(BUMPER_X, BUMPER_HEIGHT / 2, bumperCentreZ)
        .setFriction(0.02)
        .setRestitution(0.9)
        .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
        .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max)
        .setEnabled(false)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      ground,
    );
    this.bumperHandles.add(this.bumperLeft.handle);
    this.bumperHandles.add(this.bumperRight.handle);

    // Pins.
    const hullPoints = pinMesh(24, 32).positions;
    const sortedSpots = PIN_SPOTS.slice().sort(
      (a, b) => a.pinNumber - b.pinNumber,
    );

    this.pins = sortedSpots.map((spot, renderIndex) => {
      const transverseInertia = PIN_MASS * PIN_RG_SQUARED_HORIZONTAL;
      const axialInertia = (PIN_MASS * PIN_AXIAL_RADIUS * PIN_AXIAL_RADIUS) / 2;
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(spot.x, 0, spot.z)
          .setCanSleep(true)
          .setLinearDamping(PIN_LINEAR_DAMPING)
          .setAngularDamping(PIN_ANGULAR_DAMPING)
          .setAdditionalMassProperties(
            PIN_MASS,
            { x: 0, y: PIN_COM_HEIGHT, z: 0 },
            {
              x: transverseInertia,
              y: axialInertia,
              z: transverseInertia,
            },
            { x: 0, y: 0, z: 0, w: 1 },
          )
          .setAdditionalSolverIterations(4),
      );
      const hull = RAPIER.ColliderDesc.convexHull(hullPoints);
      const desc = hull ?? RAPIER.ColliderDesc.cylinder(PIN_HEIGHT / 2, 0.045);
      desc
        .setTranslation(0, PIN_BASE_HEIGHT, 0)
        .setFriction(0.42)
        .setRestitution(PIN_RESTITUTION)
        // Mass + COM + inertia are supplied on the rigid body; the shape
        // itself contributes no extra mass.
        .setDensity(0)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
      const hullCollider = this.world.createCollider(desc, body);
      const baseCollider = this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(
          PIN_BASE_HALF_WIDTH,
          PIN_BASE_HEIGHT / 2,
          PIN_BASE_HALF_WIDTH,
        )
          .setTranslation(0, PIN_BASE_HEIGHT / 2, 0)
          .setFriction(0.42)
          .setRestitution(PIN_RESTITUTION)
          .setDensity(0)
          .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
        body,
      );
      const colliders = [hullCollider, baseCollider] as const;
      for (const collider of colliders) this.pinHandles.add(collider.handle);
      return {
        pinNumber: spot.pinNumber,
        origin: { x: spot.x, z: spot.z },
        body,
        colliders,
        renderIndex,
        enabled: true,
      };
    });

    // Ball.
    this.ballBody = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(0, BALL_START_Y, ADDRESS_Z)
        .setCcdEnabled(true)
        .setLinearDamping(BALL_LINEAR_DAMPING)
        .setAngularDamping(BALL_ANGULAR_DAMPING)
        .setAdditionalMass(BALL_MASS),
    );
    this.ballCollider = this.world.createCollider(
      RAPIER.ColliderDesc.ball(BALL_RADIUS)
        .setFriction(0.3)
        .setRestitution(BALL_RESTITUTION)
        .setDensity(0)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      this.ballBody,
    );

    this.resetBall();
    this.resetFullRack();
  }

  private createPinSet(
    laneX: number,
    renderIndexBase: number,
    startEnabled: boolean,
  ): PinState[] {
    const hullPoints = pinMesh(24, 32).positions;
    const sortedSpots = PIN_SPOTS.slice().sort((a, b) => a.pinNumber - b.pinNumber);
    return sortedSpots.map((spot, index) => {
      const transverseInertia = PIN_MASS * PIN_RG_SQUARED_HORIZONTAL;
      const axialInertia = (PIN_MASS * PIN_AXIAL_RADIUS * PIN_AXIAL_RADIUS) / 2;
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(laneX + spot.x, 0, spot.z)
          .setCanSleep(true)
          .setLinearDamping(PIN_LINEAR_DAMPING)
          .setAngularDamping(PIN_ANGULAR_DAMPING)
          .setAdditionalMassProperties(
            PIN_MASS,
            { x: 0, y: PIN_COM_HEIGHT, z: 0 },
            { x: transverseInertia, y: axialInertia, z: transverseInertia },
            { x: 0, y: 0, z: 0, w: 1 },
          )
          .setAdditionalSolverIterations(4),
      );
      const hull = RAPIER.ColliderDesc.convexHull(hullPoints);
      const desc = hull ?? RAPIER.ColliderDesc.cylinder(PIN_HEIGHT / 2, 0.045);
      desc
        .setTranslation(0, PIN_BASE_HEIGHT, 0)
        .setFriction(0.42)
        .setRestitution(PIN_RESTITUTION)
        .setDensity(0)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
      const hullCollider = this.world.createCollider(desc, body);
      const baseCollider = this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(
          PIN_BASE_HALF_WIDTH,
          PIN_BASE_HEIGHT / 2,
          PIN_BASE_HALF_WIDTH,
        )
          .setTranslation(0, PIN_BASE_HEIGHT / 2, 0)
          .setFriction(0.42)
          .setRestitution(PIN_RESTITUTION)
          .setDensity(0)
          .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
        body,
      );
      const colliders = [hullCollider, baseCollider] as const;
      for (const collider of colliders) this.pinHandles.add(collider.handle);
      if (!startEnabled) {
        for (const collider of colliders) collider.setEnabled(false);
        body.setBodyType(RAPIER.RigidBodyType.Fixed, true);
        body.sleep();
      }
      return {
        pinNumber: spot.pinNumber,
        origin: { x: laneX + spot.x, z: spot.z },
        body,
        colliders,
        renderIndex: renderIndexBase + index,
        enabled: startEnabled,
      };
    });
  }

  private ensureLaneBuilt(laneX: number): void {
    if (laneX === 0 || this.builtExtraLanes.has(laneX)) return;
    this.builtExtraLanes.add(laneX);

    const laneStart = LANE_START;
    const laneEnd = PIN_DECK_END;
    const length = laneStart - laneEnd;
    const lengthCentre = (laneStart + laneEnd) / 2;
    const totalHalfWidth = LANE_HALF_WIDTH + GUTTER_WIDTH;
    const ground = this.ground;

    // Static lane geometry (so the ball can land/roll there).
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(LANE_HALF_WIDTH, 0.05, length / 2)
        .setTranslation(laneX, -0.05, lengthCentre)
        .setFriction(0.55)
        .setRestitution(0.02)
        .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min),
      ground,
    );
    addGutterColliders(this.world, ground, -1, laneX, PIN_DECK_END);
    addGutterColliders(this.world, ground, 1, laneX, PIN_DECK_END);
    for (const side of [-1, 1] as const) {
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(0.02, 0.09, length / 2)
          .setTranslation(laneX + side * (totalHalfWidth + 0.02), 0.07, lengthCentre)
          .setFriction(0.4)
          .setRestitution(0.12)
          .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min),
        ground,
      );
    }

    const kbStart = -(HEADPIN_DISTANCE - 0.55);
    for (const side of [-1, 1] as const) {
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(0.025, 0.24, Math.abs(PIN_DECK_END - kbStart) / 2)
          .setTranslation(laneX + side * (LANE_HALF_WIDTH + 0.03), 0.24, (kbStart + PIN_DECK_END) / 2)
          .setFriction(0.35)
          .setRestitution(0.38)
          .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min),
        ground,
      );
    }

    const pStart = PIN_DECK_END;
    const pEnd = PIN_DECK_END - BACK_WALL_MARGIN;
    const pCentreZ = (pStart + pEnd) / 2;
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(totalHalfWidth, 0.05, Math.abs(pEnd - pStart) / 2)
        .setTranslation(laneX, -PIT_DEPTH - 0.05, pCentreZ)
        .setFriction(0.5)
        .setRestitution(0.02)
        .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min),
      ground,
    );
    for (const side of [-1, 1] as const) {
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(0.04, PIT_DEPTH / 2 + 0.15, Math.abs(pEnd - pStart) / 2)
          .setTranslation(laneX + side * (totalHalfWidth + 0.04), -PIT_DEPTH / 2 + 0.08, pCentreZ)
          .setFriction(0.4)
          .setRestitution(0.1)
          .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min),
        ground,
      );
    }
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(totalHalfWidth, PIT_DEPTH / 2 + 0.15, 0.06)
        .setTranslation(laneX, -PIT_DEPTH / 2 + 0.08, pEnd)
        .setFriction(0.4)
        .setRestitution(0.08)
        .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min),
      ground,
    );

    // Pins for this lane, created active when the ball actually enters.
    const pins = this.createPinSet(laneX, 0, true);
    this.extraLanePins.set(laneX, pins);
  }

  /** Ensure the nearest non-home lane exists and is awake (easter egg). */
  activateLaneAtX(x: number): number | undefined {
    const laneX = this.laneOffsetForX(x);
    if (Math.abs(x - laneX) > LANE_PITCH * 0.5) return undefined;
    if (laneX === 0) return undefined;
    this.ensureLaneBuilt(laneX);
    const pins = this.extraLanePins.get(laneX);
    if (pins) for (const pin of pins) pin.body.wakeUp();
    return laneX;
  }

  laneOffsetForX(x: number): number {
    let best = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const laneX of ALL_LANE_OFFSETS) {
      const dist = Math.abs(x - laneX);
      if (dist < bestDist) {
        bestDist = dist;
        best = laneX;
      }
    }
    return best;
  }

  // ------------------------------------------------------------------
  // Ball
  // ------------------------------------------------------------------

  ballPosition(): { x: number; y: number; z: number } {
    const p = this.ballBody.translation();
    return { x: p.x, y: p.y, z: p.z };
  }

  ballVelocity(): { x: number; y: number; z: number } {
    const v = this.ballBody.linvel();
    return { x: v.x, y: v.y, z: v.z };
  }

  ballSpeed(): number {
    const v = this.ballBody.linvel();
    return Math.hypot(v.x, v.y, v.z);
  }

  ballRotation(): { x: number; y: number; z: number; w: number } {
    const q = this.ballBody.rotation();
    return { x: q.x, y: q.y, z: q.z, w: q.w };
  }

  /** Reset ball to address at `x`, killing velocity. Keeps it dynamic. */
  resetBall(x = 0): void {
    const clamped = clamp(x, -SHUFFLE_LIMIT, SHUFFLE_LIMIT);
    this.ballBody.setTranslation(
      { x: clamped, y: BALL_START_Y, z: ADDRESS_Z },
      true,
    );
    this.ballBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.ballBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.ballPitDamped = false;
    this.ballBody.setLinearDamping(BALL_LINEAR_DAMPING);
    this.ballBody.setAngularDamping(BALL_ANGULAR_DAMPING);
    this.ballBody.wakeUp();
  }

  /**
   * Launch. `aim` radians off straight down the lane; `power` 0…1;
   * `hook` -1…1 lateral spin; `originX` lane shuffle. Returns launch speed.
   * `loft` adds a small upward release velocity (easter egg).
   */
  launch(options: {
    readonly aim: number;
    readonly power: number;
    readonly hook?: number;
    readonly originX?: number;
    readonly loft?: number;
  }): number {
    const aim = clamp(options.aim, -AIM_LIMIT, AIM_LIMIT);
    const power = clamp(options.power, 0, 1);
    const hook = clamp(options.hook ?? 0, -1, 1);
    const loft = clamp(options.loft ?? 0, 0, 8);
    const speed = MIN_THROW_SPEED + power * (MAX_THROW_SPEED - MIN_THROW_SPEED);
    const originX = clamp(options.originX ?? 0, -SHUFFLE_LIMIT, SHUFFLE_LIMIT);

    const forwardX = Math.sin(aim);
    const forwardZ = -Math.cos(aim);
    const vx = forwardX * speed;
    const vz = forwardZ * speed;

    this.resetBall(originX);
    this.ballBody.setLinvel({ x: vx, y: loft, z: vz }, true);
    // Rolling without slip: ωx = v/R. A component of spin about Z gives the
    // ball its late lateral hook; positive hook curves to the bowler's right.
    const spin = speed / BALL_RADIUS;
    this.ballBody.setAngvel(
      { x: -spin, y: hook * 2.4, z: -hook * spin * 0.8 },
      true,
    );
    this.lastHook = hook;
    this.ballBody.wakeUp();

    // Re-activate standing pins for a new roll.
    for (const pin of this.pins) {
      if (!pin.enabled) continue;
      pin.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
      pin.body.wakeUp();
    }

    this.rollActive = true;
    this.rollStartedAt = this.elapsedTotal;
    this.standingBeforeCount = this.standingPins().filter(Boolean).length;
    this.stillFor = 0;
    return speed;
  }

  // ------------------------------------------------------------------
  // Pins
  // ------------------------------------------------------------------

  pinPoses(): PinPose[] {
    return this.pins.map((pin) => {
      const p = pin.body.translation();
      const q = pin.body.rotation();
      return {
        pinNumber: pin.pinNumber,
        x: p.x,
        y: p.y,
        z: p.z,
        qx: q.x,
        qy: q.y,
        qz: q.z,
        qw: q.w,
        standing: pin.enabled && this.isPinStanding(pin),
        enabled: pin.enabled,
      };
    });
  }

  extraLanePinPoses(laneX: number): PinPose[] | undefined {
    const pins = this.extraLanePins.get(laneX);
    if (!pins) return undefined;
    return pins.map((pin) => {
      const p = pin.body.translation();
      const q = pin.body.rotation();
      return {
        pinNumber: pin.pinNumber,
        x: p.x,
        y: p.y,
        z: p.z,
        qx: q.x,
        qy: q.y,
        qz: q.z,
        qw: q.w,
        standing: pin.enabled && this.isPinStanding(pin),
        enabled: pin.enabled,
      };
    });
  }

  /** Booleans per pin in traditional pin-number order. */
  standingPins(): boolean[] {
    return this.pins
      .slice()
      .sort((a, b) => a.pinNumber - b.pinNumber)
      .map((pin) => pin.enabled && this.isPinStanding(pin));
  }

  standingCount(): number {
    return this.standingPins().filter(Boolean).length;
  }

  private isPinStanding(pin: PinState): boolean {
    const p = pin.body.translation();
    const q = pin.body.rotation();
    const up = quatRotate(q, { x: 0, y: 1, z: 0 });
    const tilt = Math.acos(clamp(up.y, -1, 1));
    if (tilt > STANDING_TILT_RAD) return false;
    const dx = p.x - pin.origin.x;
    const dz = p.z - pin.origin.z;
    if (Math.hypot(dx, dz) > STANDING_DISPLACEMENT) return false;
    if (p.y < -0.05 || p.y > FALLEN_OFF_PIN_DECK) return false;
    return true;
  }

  /** Knocked pins are removed; standing pins are frozen in place. */
  sweepFallen(): void {
    for (const pin of this.pins) {
      if (!pin.enabled) continue;
      if (this.isPinStanding(pin)) {
        pin.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        pin.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
        pin.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
      } else {
        pin.enabled = false;
        for (const collider of pin.colliders) collider.setEnabled(false);
        pin.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
        pin.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        pin.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
        pin.body.setTranslation(
          { x: pin.origin.x, y: -50, z: pin.origin.z },
          true,
        );
      }
    }
  }

  /** Full re-rack: restore all ten pins upright at their triangle spots. */
  resetFullRack(): void {
    const sorted = this.pins.slice().sort((a, b) => a.pinNumber - b.pinNumber);
    const spots = PIN_SPOTS.slice().sort((a, b) => a.pinNumber - b.pinNumber);
    for (let index = 0; index < sorted.length; index++) {
      const pin = sorted[index]!;
      const spot = spots[index]!;
      pin.enabled = true;
      for (const collider of pin.colliders) collider.setEnabled(true);
      pin.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
      pin.body.setTranslation({ x: spot.x, y: 0, z: spot.z }, true);
      pin.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      pin.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      pin.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      pin.body.wakeUp();
    }
  }

  /** Roll result; `pinfall` pins knocked this roll. */
  takeRollResult(): { pinfall: number; standingAfter: boolean[] } {
    const standingAfter = this.standingPins();
    const standingAfterCount = standingAfter.filter(Boolean).length;
    const pinfall = clamp(
      this.standingBeforeCount - standingAfterCount,
      0,
      this.standingBeforeCount,
    );
    return { pinfall, standingAfter };
  }

  get standingBefore(): number {
    return this.standingBeforeCount;
  }

  // ------------------------------------------------------------------
  // Bumpers
  // ------------------------------------------------------------------

  setBumpers(enabled: boolean): void {
    this.bumperLeft.setEnabled(enabled);
    this.bumperRight.setEnabled(enabled);
  }

  bumpersEnabled(): boolean {
    return this.bumperLeft.isEnabled();
  }

  // ------------------------------------------------------------------
  // Contacts
  // ------------------------------------------------------------------

  takeContacts(): ContactEvent[] {
    if (this.contactEvents.length === 0) return [];
    const events = this.contactEvents.slice();
    this.contactEvents.length = 0;
    return events;
  }

  /** Whether the ball has left the playing surface into a gutter. */
  ballInGutter(): boolean {
    const p = this.ballPosition();
    return Math.abs(p.x) > LANE_HALF_WIDTH + 0.02;
  }

  /** Whether the ball has dropped into the pit behind the pin deck. */
  ballInPit(): boolean {
    const p = this.ballPosition();
    return p.z < PIN_DECK_END + 0.05 && p.y < -0.2;
  }

  // ------------------------------------------------------------------
  // Stepping + settle
  // ------------------------------------------------------------------

  /** Advance physics; returns true when the current roll has settled. */
  update(dt: number): boolean {
    if (this.disposed) return false;
    let steps = 0;
    this.accumulator += Math.min(dt, 0.05);
    while (this.accumulator >= FIXED_DT && steps < 24) {
      this.accumulator -= FIXED_DT;
      steps += 1;
      this.elapsedTotal += FIXED_DT;
      this.applyHookForce();
      this.world.step(this.eventQueue);
      this.drainContacts();
    }
    if (steps >= 24) this.accumulator = 0;

    if (!this.ballPitDamped && this.ballInPit()) {
      this.ballPitDamped = true;
      this.ballBody.setLinearDamping(BALL_PIT_DAMPING);
      this.ballBody.setAngularDamping(BALL_PIT_DAMPING);
    }

    if (!this.rollActive) return false;

    const ballStill = this.ballSpeed() < SETTLE_SPEED;
    const pinsStill = this.pins.every((pin) => {
      // Knocked-over pins only add motion to the pit. Waiting for every
      // tumbling pin to stop made rolls sit at the timeout instead of
      // finishing once the standing rack and ball were quiet.
      if (!pin.enabled || !this.isPinStanding(pin)) return true;
      const v = pin.body.linvel();
      const w = pin.body.angvel();
      return (
        Math.hypot(v.x, v.y, v.z) < SETTLE_SPEED &&
        Math.hypot(w.x, w.y, w.z) < SETTLE_ANGULAR
      );
    });
    if (ballStill && pinsStill) this.stillFor += dt;
    else this.stillFor = 0;

    const rollTime = this.elapsedTotal - this.rollStartedAt;
    const settled = rollTime > MIN_ROLL_TIME && this.stillFor > SETTLE_TIME;
    // Early outs still require pins to have stopped; a sleeping *ball* never
    // ends a roll on its own.
    const ballDone =
      rollTime > MIN_ROLL_TIME &&
      (this.ballInPit() ||
        (this.ballInGutter() && this.ballPosition().z < PIN_DECK_END + 0.1) ||
        (this.ballInGutter() && this.stillFor > 0.25)) &&
      ballStill &&
      pinsStill;
    const timedOut = rollTime > MAX_ROLL_TIME;

    if (settled || ballDone || timedOut) {
      this.rollActive = false;
      this.lastSettleReason = settled
        ? "settled"
        : ballDone
          ? "ballDone"
          : "timedOut";
      this.lastRollTime = rollTime;
      return true;
    }
    return false;
  }

  /**
   * A small, deliberately arcadey lateral force while the ball is on the lane
   * and still fast enough to curve. Friction from the tilted spin alone is too
   * subtle at this scale; this makes hook readable without affecting a
   * straight (hook = 0) shot.
   */
  private applyHookForce(): void {
    if (!this.rollActive) return;
    const p = this.ballBody.translation();
    if (p.z > 0 || p.z < -(HEADPIN_DISTANCE - 0.1)) return;
    if (Math.abs(p.x) > LANE_HALF_WIDTH) return;
    const v = this.ballBody.linvel();
    const speed = Math.hypot(v.x, v.z);
    if (speed < 1) return;
    const hook = this.lastHook;
    if (Math.abs(hook) < 0.01) return;
    const force = hook * 5.5 * clamp(speed / MAX_THROW_SPEED, 0.2, 1);
    // Rapier's addForce persists until resetForces, so applying it every
    // substep would accumulate a runaway side force. An impulse for this step
    // gives the same effect without the buildup.
    this.ballBody.applyImpulse({ x: force * FIXED_DT, y: 0, z: 0 }, true);
  }

  private lastHook = 0;

  private drainContacts(): void {
    const ballHandle = this.ballCollider.handle;
    this.eventQueue.drainCollisionEvents((handle1, handle2, started) => {
      if (!started) return;
      let other: number | undefined;
      if (handle1 === ballHandle) other = handle2;
      else if (handle2 === ballHandle) other = handle1;

      if (other !== undefined) {
        if (this.pinHandles.has(other)) {
          this.pushContact("pin", this.ballSpeed());
        } else if (this.bumperHandles.has(other)) {
          this.pushContact("bumper", this.ballSpeed());
        }
        return;
      }

      if (this.pinHandles.has(handle1) && this.pinHandles.has(handle2)) {
        this.pushContact("pin-pin", 1.2);
      }
    });
  }

  private pushContact(kind: ContactEvent["kind"], speed: number): void {
    this.contactEvents.push({ kind, speed });
    if (this.contactEvents.length > 64) this.contactEvents.shift();
  }

  dispose(): void {
    this.disposed = true;
    this.eventQueue.free();
    this.world.free();
  }
}
