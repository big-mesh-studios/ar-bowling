/**
 * BowlingWorld: scene, physics, match, rendering, audio, camera, commentary.
 *
 * One Rapier world + RMSL scene. The pure `BowlingMatch` tracks scoring;
 * `BowlingPhysics` tracks pins; rendering mirrors physics into meshes; HUD
 * state is published to Solid at HUD cadence.
 */

import {
  BoxGeometry,
  DataTexture,
  Mesh,
  MeshBasicMaterial,
  type Material,
} from "@random-mesh/rmsl/scene";
import type { PoseLandmark } from "@ar-bowling/vision";
import {
  BALL_RADIUS,
  scanRolls,
  BowlingMatch,
  type BowlingPlayer,
} from "@ar-bowling/engine";
import { CameraRig } from "./camera";
import {
  BowlingPhysics,
  LANE_HALF_WIDTH,
  SHUFFLE_LIMIT,
  AIM_LIMIT,
  ADDRESS_Z,
  PIN_DECK_END,
  LANE_PITCH,
  LIVE_LANE_INDEX,
  GUTTER_WIDTH,
} from "./physics-world";
import { buildAlley, BOWLER_OFFSET_X, BOWLER_Z, type Alley } from "./alley";
import { createPinRenderSet, type PinRenderSet } from "./pin-render";
import { ballMaterial } from "./ball-mesh";
import { toBufferGeometry, type BakedAssets } from "./asset-protocol";
import { Bowler } from "./bowler";
import { GameAudio } from "./audio";
import {
  Commentary,
  type CommentaryContext,
  type CommentaryCue,
} from "./commentary";
import { isSplit } from "./pin-splits";
import { sharePlainMaterials } from "./material-sharing";
import { mergeStaticMeshes } from "./merge-static-meshes";
import { showToast, updateHud } from "../ui/state";
import { createViewport, type Viewport } from "./viewport";
import {
  createResolutionController,
  type ResolutionController,
} from "../render/resolution-controller";

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

const PLAYER_COLOURS = [
  "#2E7BFF",
  "#FF2E88",
  "#A855F7",
  "#22D3EE",
  "#FACC15",
  "#F97316",
  "#4ADE80",
  "#F43F5E",
];

export type WorldMode = "address" | "rolling" | "settle" | "finished";

export class BowlingWorld {
  readonly viewport: Viewport;
  readonly physics: BowlingPhysics;
  readonly match: BowlingMatch;
  readonly cameraRig: CameraRig;
  readonly audio = new GameAudio();
  readonly commentary = new Commentary();
  readonly resolution: ResolutionController;
  /** Resolves after the first frame has actually been submitted to WebGL. */
  readonly firstFrame: Promise<void>;

  private readonly ball: Mesh;
  private readonly pins: PinRenderSet;
  private readonly aimLine: Mesh;
  private readonly bumperRender: Mesh[] = [];
  private readonly bowler: Bowler;
  private readonly alley: Alley;
  private readonly extraPinSets = new Map<number, PinRenderSet>();
  private readonly extraLanePinGeom: Parameters<typeof createPinRenderSet>[1];

  private mode: WorldMode = "address";
  private aimAngle = 0;
  private lanePosition = 0;
  private hook = 0;
  private lastRollMessage = "";
  private disposed = false;
  private lastFrame = 0;
  private lastHud = 0;
  private lastPose: readonly PoseLandmark[] | undefined;
  private readonly lastBallPosition = { x: 0, y: BALL_RADIUS, z: ADDRESS_Z };
  private gutterAnnounced = false;
  private inGutter = false;
  private started = false;
  private frameCount = 0;
  private fpsClock = 0;
  private fps = 0;
  private resolveFirstFrame: (() => void) | undefined;

  constructor(
    canvas: HTMLCanvasElement,
    players: readonly BowlingPlayer[],
    assets: BakedAssets,
  ) {
    this.viewport = createViewport(canvas);
    this.viewport.setBackground(0x05060c);
    this.resolution = createResolutionController(this.viewport);
    this.firstFrame = new Promise((resolve) => {
      this.resolveFirstFrame = resolve;
    });

    const scene = this.viewport.scene;
    const pinGeometry = toBufferGeometry(assets.pin);
    this.extraLanePinGeom = pinGeometry;
    this.alley = buildAlley({
      laneWood: new DataTexture(
        assets.laneWood.pixels,
        assets.laneWood.width,
        assets.laneWood.height,
      ),
      approachWood: new DataTexture(
        assets.approachWood.pixels,
        assets.approachWood.width,
        assets.approachWood.height,
      ),
      pinGeometry,
    });
    scene.add(this.alley.group);
    (window as unknown as { __scene: unknown }).__scene = scene;

    this.physics = new BowlingPhysics();
    this.match = new BowlingMatch(players);

    // Ball render mesh with drilled finger holes + swirly perlin material.
    const playerColour = this.colourForPlayer(0);
    const ballGeometry = toBufferGeometry(assets.ball);
    const ballMat = ballMaterial(
      playerColour,
      new DataTexture(
        assets.swirl.pixels,
        assets.swirl.width,
        assets.swirl.height,
      ),
    );
    this.ball = new Mesh(ballGeometry, ballMat);
    this.ball.name = "bowling-ball";
    scene.add(this.ball);

    this.pins = createPinRenderSet(10, pinGeometry);
    this.pins.group.name = "playable-pins";
    scene.add(this.pins.group);

    // Bumper render rails (inside both gutters).
    const bumperMaterial = new MeshBasicMaterial({ color: 0x2e7bff });
    const bumperGeometry = new BoxGeometry(0.035, 0.07, PIN_DECK_END + 1.4);
    const bumperX = LANE_HALF_WIDTH + 0.01;
    const leftBumper = new Mesh(bumperGeometry, bumperMaterial);
    leftBumper.position.set(-bumperX, 0.035, PIN_DECK_END / 2);
    const rightBumper = new Mesh(bumperGeometry, bumperMaterial);
    rightBumper.position.set(bumperX, 0.035, PIN_DECK_END / 2);
    leftBumper.visible = false;
    rightBumper.visible = false;
    scene.add(leftBumper, rightBumper);
    this.bumperRender.push(leftBumper, rightBumper);

    // Aim line.
    this.aimLine = new Mesh(
      new BoxGeometry(0.03, 0.005, 8),
      new MeshBasicMaterial({
        color: 0x2e7bff,
        transparent: true,
        opacity: 0.45,
      }),
    );
    scene.add(this.aimLine);

    this.bowler = new Bowler(playerColour);
    scene.add(this.bowler.root);

    // One material per distinct surface, so equal surfaces upload their
    // uniforms once; RMSL shares the compiled program across them.
    sharePlainMaterials(scene);
    mergeStaticMeshes(this.alley.group, {
      skip: (object) => object.name === "pin-setter",
    });

    this.cameraRig = new CameraRig(this.viewport.camera);
    (window as unknown as { __camera: unknown }).__camera =
      this.viewport.camera;
    (window as unknown as { __rig: unknown }).__rig = this.cameraRig;
    this.cameraRig.autoTarget(
      "address",
      { x: this.lanePosition, y: BALL_RADIUS, z: ADDRESS_Z },
      this.lastBallPosition,
      this.aimAngle,
    );
    this.cameraRig.update(1);

    this.syncRender();
    this.publish();
    this.announceMatchStart();
  }

  /**
   * Compiles the scene's shaders a few materials at a time, yielding to the
   * browser between groups.
   *
   * The renderer compiles a program synchronously, keyed by material and
   * instancing variant, so a cold shader cache turns the first full render
   * into one enormous task — on this game's ten-lane bank that used to be
   * nearly a hundred programs. The loading screen is on top of the canvas but
   * cannot repaint during a task that long, which is what the browser reports
   * as a frozen page. Rendering visible subsets instead gives each compile its
   * own task, so the loading bar keeps moving, and by the time `start()` runs
   * every program is already cached.
   */
  async warmShaders(
    onProgress?: (done: number, total: number) => void,
  ): Promise<void> {
    const scene = this.viewport.scene;
    // The renderer keys its program cache on the material plus the instancing
    // variant the mesh asks for (plain, instanced, colour-tinted instances).
    // Grouping by material alone would put three programs in one render, and
    // three back-to-back compiles are exactly the long task this method is
    // meant to avoid.
    const groups = new Map<Material, Map<string, Mesh[]>>();
    const visibility = new Map<Mesh, boolean>();

    scene.traverse((object) => {
      if (!object.isMesh) return;
      const mesh = object as Mesh;
      const instanced = (object as { isInstancedMesh?: boolean })
        .isInstancedMesh;
      const tinted =
        instanced === true &&
        (object as { instanceColor?: unknown }).instanceColor != null;
      const variant =
        instanced === true
          ? tinted
            ? "instanced+colour"
            : "instanced"
          : "plain";
      visibility.set(mesh, mesh.visible);
      let byVariant = groups.get(mesh.material);
      if (byVariant === undefined) {
        byVariant = new Map();
        groups.set(mesh.material, byVariant);
      }
      const group = byVariant.get(variant);
      if (group === undefined) byVariant.set(variant, [mesh]);
      else group.push(mesh);
    });

    const all = [...groups.values()].flatMap((byVariant) => [
      ...byVariant.values(),
    ]);
    for (const meshes of all) {
      for (const mesh of meshes) mesh.visible = false;
    }

    let done = 0;
    while (done < all.length) {
      const frameStart = performance.now();
      do {
        const meshes = all[done]!;
        for (const mesh of meshes) mesh.visible = true;
        this.viewport.renderer.render(scene, this.viewport.camera);
        for (const mesh of meshes) mesh.visible = false;
        done += 1;
        // One slow compile already took the frame's whole budget; anything
        // more would only lengthen the same task.
      } while (done < all.length && performance.now() - frameStart < 12);
      onProgress?.(done, all.length);
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );
    }

    for (const [mesh, wasVisible] of visibility) mesh.visible = wasVisible;
    // The first complete frame; its programs were all compiled above.
    this.viewport.renderer.render(scene, this.viewport.camera);
    onProgress?.(all.length, all.length);
  }

  /** Starts the game loop. Call after `warmShaders` so the first frame is quick. */
  start(): void {
    if (this.disposed || this.started) return;
    this.started = true;
    this.viewport.renderer.setAnimationLoop((time) => this.frame(time));
  }

  // ------------------------------------------------------------------
  // Accessors
  // ------------------------------------------------------------------

  get canThrow(): boolean {
    return this.mode === "address" && !this.match.matchComplete;
  }

  get currentMode(): WorldMode {
    return this.mode;
  }

  get currentPlayer(): BowlingPlayer {
    return this.match.currentPlayer;
  }

  get aim(): number {
    return this.aimAngle;
  }

  get laneX(): number {
    return this.lanePosition;
  }

  get spin(): number {
    return this.hook;
  }

  /** The render-resolution setting, for the debug console. */
  get resolutionControl(): ResolutionController {
    return this.resolution;
  }

  // ------------------------------------------------------------------
  // Input
  // ------------------------------------------------------------------

  nudgeAim(direction: number): void {
    if (this.mode !== "address") return;
    this.aimAngle = clamp(
      this.aimAngle + direction * ((1.5 * Math.PI) / 180),
      -AIM_LIMIT,
      AIM_LIMIT,
    );
    this.publish();
  }

  setAim(radians: number): void {
    if (this.mode !== "address") return;
    this.aimAngle = clamp(radians, -AIM_LIMIT, AIM_LIMIT);
    this.publish();
  }

  /** Shuffle across the foul line, in meters. */
  nudgeLanePosition(direction: number): void {
    if (this.mode !== "address") return;
    this.setLanePosition(this.lanePosition + direction * 0.04);
  }

  setLanePosition(meters: number): void {
    if (this.mode !== "address") return;
    this.lanePosition = clamp(meters, -SHUFFLE_LIMIT, SHUFFLE_LIMIT);
    this.physics.resetBall(this.lanePosition);
    this.publish();
  }

  /** Map normalized -1…1 shuffle (e.g. webcam) onto lane position. */
  setLanePositionNormalized(amount: number): void {
    this.setLanePosition(clamp(amount, -1, 1) * SHUFFLE_LIMIT);
  }

  nudgeHook(direction: number): void {
    if (this.mode !== "address") return;
    this.hook = clamp(this.hook + direction * 0.08, -1, 1);
    this.publish();
  }

  /** Latest webcam pose for avatar mirroring. */
  setPlayerPose(landmarks: readonly PoseLandmark[] | undefined): void {
    this.lastPose =
      landmarks !== undefined && landmarks.length >= 33 ? landmarks : undefined;
  }

  orbitCamera(deltaX: number, deltaY: number): void {
    this.cameraRig.orbit(deltaX, deltaY);
  }

  zoomCamera(delta: number): void {
    this.cameraRig.setZoom(delta);
  }

  setCameraMode(mode: "address" | "chase" | "pinDeck"): void {
    this.cameraRig.setMode(mode);
  }

  setCameraAuto(): void {
    this.cameraRig.setAuto();
  }

  cycleCamera(): void {
    const order = ["address", "chase", "pinDeck"] as const;
    const current = this.cameraRig.mode;
    const index = order.indexOf(current);
    this.setCameraMode(order[(index + 1) % order.length]!);
  }

  // ------------------------------------------------------------------
  // Throwing
  // ------------------------------------------------------------------

  /** Launch. `power` 0…1. `hookOverride` -1…1 else current `hook`. */
  throwBall(
    power: number,
    hookOverride?: number,
    loft = 0,
  ): boolean {
    if (!this.canThrow) return false;
    const clampedPower = clamp(power, 0, 1);
    const hookValue = clamp(hookOverride ?? this.hook, -1, 1);

    this.physics.resetBall(this.lanePosition);
    this.physics.launch({
      aim: this.aimAngle,
      power: clampedPower,
      hook: hookValue,
      originX: this.lanePosition,
      loft,
    });

    this.mode = "rolling";
    this.gutterAnnounced = false;
    this.inGutter = false;
    this.audio.throwRelease();
    this.bowler.playThrow();
    this.speak("release", { player: this.currentPlayer.name });
    this.publish();
    return true;
  }

  /** App sets charge preview while holding; drives avatar + HUD. */
  setCharging(amount: number): void {
    this.bowler.setCharging(clamp(amount, 0, 1));
  }

  // ------------------------------------------------------------------
  // Frame
  // ------------------------------------------------------------------

  private frame(timeMs: number): void {
    if (this.disposed) return;
    const time = timeMs / 1000;
    const gapMs = this.lastFrame === 0 ? 0 : (time - this.lastFrame) * 1000;
    const dt =
      this.lastFrame === 0 ? 1 / 60 : Math.min(0.05, time - this.lastFrame);
    this.lastFrame = time;

    // Feed the real gap between animation frames, not the clamped physics
    // step: the scaler judges whether the display deadline was met.
    this.resolution.update(gapMs);
    this.frameCount += 1;
    if (time - this.fpsClock >= 0.5) {
      this.fps = Math.round(this.frameCount / (time - this.fpsClock));
      this.frameCount = 0;
      this.fpsClock = time;
    }

    if (this.mode === "rolling") {
      const settled = this.physics.update(dt);
      this.drainContacts();
      this.trackGutter();
      this.checkEasterEggLane();
      if (settled) this.finalizeRoll();
    }

    const speed = this.mode === "rolling" ? this.physics.ballSpeed() : 0;
    this.audio.setRolling(
      speed,
      this.physics.ballInGutter(),
      this.mode === "rolling",
    );

    this.syncRender();

    this.alley.update(dt);

    // The avatar stands at the edge of the approach, beside the ball, so the
    // camera behind the shot always sees the lane rather than the avatar's
    // back.
    this.bowler.place(
      this.lanePosition + BOWLER_OFFSET_X,
      this.aimAngle,
      BOWLER_Z,
    );
    this.bowler.idle(time, dt, this.lastPose);

    const ballPos =
      this.mode === "address"
        ? { x: this.lanePosition, y: BALL_RADIUS, z: ADDRESS_Z }
        : this.physics.ballPosition();

    const phase =
      this.mode === "rolling"
        ? "rolling"
        : this.mode === "address"
          ? "address"
          : this.mode === "finished"
            ? "finished"
            : "settle";

    this.cameraRig.autoTarget(
      phase,
      ballPos,
      this.lastBallPosition,
      this.aimAngle,
    );
    this.lastBallPosition.x = ballPos.x;
    this.lastBallPosition.y = ballPos.y;
    this.lastBallPosition.z = ballPos.z;
    this.cameraRig.update(dt);
    this.updateAimLine();

    if (time - this.lastHud >= 0.08) {
      this.lastHud = time;
      this.publish();
    }

    this.viewport.renderer.render(this.viewport.scene, this.viewport.camera);
    if (this.resolveFirstFrame !== undefined) {
      const resolve = this.resolveFirstFrame;
      this.resolveFirstFrame = undefined;
      resolve();
    }
  }

  private trackGutter(): void {
    const inGutter = this.physics.ballInGutter();
    if (inGutter && !this.inGutter && !this.gutterAnnounced) {
      this.gutterAnnounced = true;
      this.audio.gutter();
      this.speak("gutter", { player: this.currentPlayer.name });
    }
    this.inGutter = inGutter;
  }

  private drainContacts(): void {
    for (const contact of this.physics.takeContacts()) {
      if (contact.kind === "pin") this.audio.pinContact(contact.speed, "pin");
      else if (contact.kind === "pin-pin")
        this.audio.pinContact(1.0, "pin-pin");
      else if (contact.kind === "bumper") this.audio.bumperHit(contact.speed);
    }
  }

  // ------------------------------------------------------------------
  // Roll completion
  // ------------------------------------------------------------------

  private finalizeRoll(): void {
    const player = this.currentPlayer;
    const scanBefore = scanRolls(this.match.currentRolls());
    const frameNumber = scanBefore.currentFrame;
    const wasFirstRollOfFrame = scanBefore.rollsInCurrentFrame === 0;
    const standingAfter = this.physics.standingPins();
    const standingBeforeCount = this.physics.standingBefore;
    const pinfall = clamp(
      standingBeforeCount - standingAfter.filter(Boolean).length,
      0,
      standingBeforeCount,
    );

    let result: ReturnType<BowlingMatch["recordRoll"]>;
    try {
      result = this.match.recordRoll(pinfall);
    } catch (error) {
      console.error("recordRoll failed", error, { pinfall, frameNumber });
      this.mode = this.match.matchComplete ? "finished" : "address";
      return;
    }

    // Re-rack / sweep.
    this.alley.cycleSetter();
    if (result.fullReset) this.physics.resetFullRack();
    else this.physics.sweepFallen();
    this.physics.resetBall(this.lanePosition);

    // Bumpers + avatar follow the incoming player.
    const incoming = this.match.currentPlayer;
    const incomingIndex = this.match.currentPlayerIndex;
    this.physics.setBumpers(incoming.bumpers);
    this.renderBumpers(incoming.bumpers);
    this.bowler.setColour(this.colourForPlayer(incomingIndex));

    this.lastRollMessage = `${player.name}: ${pinfall} pin${pinfall === 1 ? "" : "s"}`;

    // Audio.
    if (pinfall >= 8 || result.strike) this.audio.pinStorm(pinfall);
    if (result.strike) this.audio.strike();
    else if (result.spare) this.audio.spare();
    if (result.frameCompleted) this.audio.frameComplete();
    if (result.matchComplete) this.audio.gameComplete();

    // Commentary.
    const scoreForPlayer =
      this.match.snapshot().find((entry) => entry.player.id === player.id)
        ?.score ?? 0;
    const context: CommentaryContext = {
      player: player.name,
      frame: result.frame,
      roll: result.rollInFrame,
      pinfall,
      pinsKnocked: pinfall,
      remaining: standingAfter.filter(Boolean).length,
      score: scoreForPlayer,
      nextPlayer: incoming.name,
    };

    if (result.matchComplete) {
      const snapshot = this.match.snapshot();
      let winner = snapshot[0]!.player.name;
      let best = -1;
      for (const entry of snapshot) {
        if (entry.score > best) {
          best = entry.score;
          winner = entry.player.name;
        }
      }
      this.speak("matchOver", { ...context, winner, leader: winner });
    } else if (result.strike) {
      this.speak("strike", context);
    } else if (result.spare) {
      this.speak("spare", context);
    } else if (pinfall === 0) {
      if (this.inGutter)
        this.speak("gutter", context); // already announced mid-roll
      else if (result.frameCompleted) {
        if (wasFirstRollOfFrame)
          this.speak("open", { ...context, remaining: 10 });
        else this.speak("missedSpare", context);
      } else if (wasFirstRollOfFrame)
        this.speak("fewPins", { ...context, remaining: 10 });
      else this.speak("missedSpare", context);
    } else if (wasFirstRollOfFrame && !result.frameCompleted) {
      if (isSplit(standingAfter)) this.speak("split", context);
      else if (pinfall >= 6) this.speak("manyPins", context);
      else this.speak("fewPins", context);
    } else if (result.frameCompleted) {
      this.speak("open", context);
    } else if (pinfall >= 4) {
      this.speak("manyPins", context);
    } else {
      this.speak("fewPins", context);
    }

    if (result.frameCompleted && !result.matchComplete) {
      const nextFrame = scanRolls(this.match.currentRolls()).currentFrame;
      const nextPlayer = this.match.currentPlayer;
      this.speak("frameStart", { player: nextPlayer.name, frame: nextFrame });
    }

    this.mode = result.matchComplete ? "finished" : "address";
    this.publish();
    showToast(this.lastRollMessage, result.strike ? "good" : "info");
  }

  private speak(cue: CommentaryCue, context: CommentaryContext): void {
    this.commentary.commentary(cue, context);
  }

  private announceMatchStart(): void {
    this.speak("matchStart", { players: this.match.playerCount });
    this.speak("frameStart", { player: this.currentPlayer.name, frame: 1 });
    this.physics.setBumpers(this.currentPlayer.bumpers);
    this.renderBumpers(this.currentPlayer.bumpers);
  }

  private colourForPlayer(index: number): string {
    return PLAYER_COLOURS[index % PLAYER_COLOURS.length]!;
  }

  private renderBumpers(enabled: boolean): void {
    for (const bumper of this.bumperRender) bumper.visible = enabled;
  }

  // ------------------------------------------------------------------
  // Render sync
  // ------------------------------------------------------------------

  private checkEasterEggLane(): void {
    const x = this.physics.ballPosition().x;
    // Quick reject: still on/near home lane.
    if (Math.abs(x) < LANE_HALF_WIDTH + GUTTER_WIDTH) return;
    const laneX = this.physics.activateLaneAtX(x);
    if (laneX === undefined) return;
    if (this.extraPinSets.has(laneX)) return;

    // First time this lane is entered: create renderable pins and hide decor pins.
    const render = createPinRenderSet(10, this.extraLanePinGeom);
    render.group.name = `easter-pins-${laneX}`;
    this.viewport.scene.add(render.group);
    const poses = this.physics.extraLanePinPoses(laneX);
    if (poses) {
      for (let index = 0; index < poses.length; index++) {
        const pose = poses[index];
        if (!pose) continue;
        render.write(index, pose.x, pose.y, pose.z, pose.qx, pose.qy, pose.qz, pose.qw, pose.enabled);
      }
      render.commit();
    }
    this.extraPinSets.set(laneX, render);

    const laneIndex = Math.round(laneX / LANE_PITCH) + LIVE_LANE_INDEX;
    this.alley.hideDressingPinsForLane(laneIndex);
  }

  private syncRender(): void {
    const ballPos =
      this.mode === "address"
        ? { x: this.lanePosition, y: BALL_RADIUS, z: ADDRESS_Z }
        : this.physics.ballPosition();
    this.ball.position.set(ballPos.x, ballPos.y, ballPos.z);
    if (this.mode !== "address") {
      const q = this.physics.ballRotation();
      this.ball.quaternion.set(q.x, q.y, q.z, q.w);
    } else {
      this.ball.quaternion.set(0, 0, 0, 1);
    }

    const poses = this.physics.pinPoses();
    for (let index = 0; index < poses.length; index++) {
      const pose = poses[index];
      if (pose === undefined) continue;
      this.pins.write(
        index,
        pose.x,
        pose.y,
        pose.z,
        pose.qx,
        pose.qy,
        pose.qz,
        pose.qw,
        pose.enabled,
      );
    }
    this.pins.commit();

    for (const [laneX, render] of this.extraPinSets) {
      const poses = this.physics.extraLanePinPoses(laneX);
      if (!poses) continue;
      for (let index = 0; index < poses.length; index++) {
        const pose = poses[index];
        if (pose === undefined) continue;
        render.write(
          index,
          pose.x,
          pose.y,
          pose.z,
          pose.qx,
          pose.qy,
          pose.qz,
          pose.qw,
          pose.enabled,
        );
      }
      render.commit();
    }
  }

  private updateAimLine(): void {
    const address =
      this.mode === "address"
        ? { x: this.lanePosition, y: BALL_RADIUS, z: ADDRESS_Z }
        : this.physics.ballPosition();
    const forwardX = Math.sin(this.aimAngle);
    const forwardZ = -Math.cos(this.aimAngle);
    const length = 8;
    this.aimLine.visible = this.mode === "address";
    this.aimLine.position.set(
      address.x + forwardX * (length / 2),
      BALL_RADIUS + 0.02,
      address.z + forwardZ * (length / 2),
    );
    this.aimLine.rotation.y = Math.PI - this.aimAngle;
  }

  // ------------------------------------------------------------------
  // HUD
  // ------------------------------------------------------------------

  publish(): void {
    const snapshot = this.match.snapshot();
    const currentPlayer = this.match.currentPlayer;
    const currentSnapshot = snapshot[this.match.currentPlayerIndex];
    const scan = scanRolls(this.match.currentRolls());

    updateHud({
      playerName: currentPlayer.name,
      playerIndex: this.match.currentPlayerIndex,
      playerCount: this.match.playerCount,
      playerBumpers: currentPlayer.bumpers,
      frame: scan.currentFrame,
      rollInFrame: scan.rollsInCurrentFrame + 1,
      pinsStanding: this.physics.standingCount(),
      pinRack: this.physics.standingPins(),
      mode: this.mode,
      message: this.lastRollMessage,
      scoreboard: snapshot,
      score: currentSnapshot?.score ?? 0,
      aimDegrees: Math.round((this.aimAngle * 180) / Math.PI),
      lanePosition: this.lanePosition,
      shuffleLimit: SHUFFLE_LIMIT,
      hook: this.hook,
      cameraMode: this.cameraRig.mode,
      final: this.match.matchComplete,
      fps: this.fps,
    });
  }

  // ------------------------------------------------------------------
  // Lifecycle
  // ------------------------------------------------------------------

  startAudio(): void {
    this.audio.unlock();
    this.commentary.unlock();
  }

  toggleAudio(): boolean {
    const muted = this.audio.toggleMuted();
    this.commentary.setMuted(muted);
    updateHud({ audioMuted: muted });
    return muted;
  }

  dispose(): void {
    this.disposed = true;
    this.viewport.renderer.setAnimationLoop(null);
    this.audio.dispose();
    this.commentary.dispose();
    this.physics.dispose();
    this.alley.dispose();
    this.bowler.dispose();
    this.pins.dispose();
    this.ball.geometry.dispose();
    this.aimLine.geometry.dispose();
    this.viewport.dispose();
  }
}
