/** Address / chase / pin-deck cameras with gentle orbit + zoom. */

import { PerspectiveCamera, Vector3 } from "@random-mesh/rmsl/scene";
import { BALL_RADIUS, HEADPIN_DISTANCE } from "@ar-bowling/engine";
import { LANE_HALF_WIDTH } from "./physics-world";

export type CameraMode = "address" | "chase" | "pinDeck";

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

export class CameraRig {
  mode: CameraMode = "address";
  /** Extra orbit, radians. */
  yaw = 0;
  pitch = 0.12;
  zoom = 1;
  /** Auto mode follows game phase; false honors `mode`. */
  auto = true;

  private readonly position = new Vector3();
  private readonly look = new Vector3();
  private readonly targetPosition = new Vector3();
  private readonly targetLook = new Vector3();
  private readonly direction = new Vector3(0, 0, -1);
  private initialised = false;
  debugFrames = 0;
  debugDt = 0;

  constructor(readonly camera: PerspectiveCamera) {}

  orbit(deltaX: number, deltaY: number): void {
    this.yaw = clamp(this.yaw + deltaX * 0.006, -1.1, 1.1);
    this.pitch = clamp(this.pitch + deltaY * 0.004, -0.12, 0.7);
  }

  setZoom(delta: number): void {
    this.zoom = clamp(this.zoom * (1 + delta * 0.0012), 0.55, 1.9);
  }

  setMode(mode: CameraMode): void {
    this.auto = false;
    this.mode = mode;
  }

  setAuto(): void {
    this.auto = true;
  }

  /** Address: behind the ball on the foul line, aimed down the shot. */
  address(ball: { x: number; y: number; z: number }, aim: number): void {
    const activeMode = this.mode;
    if (activeMode === "pinDeck") return this.pinDeck();
    this.mode = "address";
    const forwardX = Math.sin(aim + this.yaw * 0.5);
    const forwardZ = -Math.cos(aim + this.yaw * 0.5);
    const rightX = Math.cos(aim);
    const rightZ = Math.sin(aim);
    // Stand well back and a little high, offset to one side so the avatar
    // frames the shot instead of blocking the lane.
    const back = 6.6 * this.zoom;
    const height = 1.74 + this.pitch * 2.4;
    const side = 0.3;
    this.targetPosition.set(
      ball.x - forwardX * back + rightX * side,
      ball.y + height,
      ball.z - forwardZ * back + rightZ * side,
    );
    this.targetLook.set(
      ball.x + forwardX * 13,
      ball.y + 0.7 + this.pitch * 2.4,
      ball.z + forwardZ * 13,
    );
  }

  /** Chase: behind and above the rolling ball, looking down-lane. */
  chase(
    ball: { x: number; y: number; z: number },
    previous: { x: number; y: number; z: number },
  ): void {
    this.mode = "chase";
    const dx = ball.x - previous.x;
    const dz = ball.z - previous.z;
    if (Math.hypot(dx, dz) > 0.02) this.direction.set(dx, 0, dz).normalize();
    const forwardX = this.direction.x;
    const forwardZ = this.direction.z;
    const back = 3.4 * this.zoom;
    const height = 1.35 + this.pitch * 3;
    this.targetPosition.set(
      ball.x - forwardX * back,
      ball.y + height,
      ball.z - forwardZ * back,
    );
    this.targetLook.set(
      ball.x + forwardX * 4,
      ball.y + 0.2,
      ball.z + forwardZ * 4,
    );
  }

  /** Pin deck: close, slightly elevated view of the live triangle. */
  pinDeck(): void {
    this.mode = "pinDeck";
    const side = this.yaw > 0 ? 1 : -1;
    const width = 0.5 * this.zoom;
    this.targetPosition.set(
      side * width,
      1.02 + this.pitch * 2.2,
      -HEADPIN_DISTANCE + 1.45,
    );
    this.targetLook.set(0, PIN_DECK_TARGET_Y, -HEADPIN_DISTANCE - 0.62);
  }

  /** What the current phase wants when in auto mode. */
  autoTarget(
    phase: "address" | "rolling" | "settle" | "finished",
    ball: { x: number; y: number; z: number },
    previous: { x: number; y: number; z: number },
    aim: number,
  ): void {
    if (!this.auto) {
      switch (this.mode) {
        case "chase":
          this.chase(ball, previous);
          return;
        case "pinDeck":
          this.pinDeck();
          return;
        default:
          this.address(ball, aim);
          return;
      }
    }
    switch (phase) {
      case "rolling":
        this.chase(ball, previous);
        return;
      case "settle":
        this.pinDeck();
        return;
      case "finished":
        this.pinDeck();
        return;
      default:
        this.address(ball, aim);
    }
  }

  update(dt: number): void {
    this.debugFrames += 1;
    this.debugDt = dt;
    if (!this.initialised) {
      this.position.copy(this.targetPosition);
      this.look.copy(this.targetLook);
      this.initialised = true;
    }
    const speed = this.mode === "chase" ? 5.5 : 2.6;
    const alpha = 1 - Math.exp(-speed * dt);
    this.position.lerp(this.targetPosition, alpha);
    this.look.lerp(this.targetLook, Math.min(1, alpha * 1.3));
    // Keep camera above the floor.
    if (this.position.y < BALL_RADIUS + 0.4)
      this.position.y = BALL_RADIUS + 0.4;
    this.camera.position.copy(this.position);
    this.camera.lookAt(this.look);
  }
}

const PIN_DECK_TARGET_Y = 0.25;
