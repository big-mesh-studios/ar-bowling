/**
 * App shell: pre-game player setup → game. Hold-to-charge throwing shared by
 * keyboard, mouse, touchscreen, on-screen buttons and webcam pose events.
 */

import { createSignal, onSettled, Show } from "solid-js";
import type { BowlingPlayer } from "@ar-bowling/engine";
import { BowlingWorld } from "./game/world";
import { createBowlingInput } from "./game/input";
import {
  manualAimErrorFor,
  manualOverchargeFor,
  manualPowerFor,
} from "./game/manual-power";
import { BowlingVisionTracker } from "./vision/tracker";
import { shuffleFromPose, type PoseThrowEvent } from "@ar-bowling/vision";
import { Hud } from "./ui/Hud";
import { SetupScreen } from "./ui/SetupScreen";
import { showToast, updateHud } from "./ui/state";

let charging = false;
let chargeStartedAt = 0;
let chargeFrame = 0;
let worldRef: BowlingWorld | undefined;

function cancelCharge(): void {
  if (!charging) return;
  charging = false;
  if (chargeFrame !== 0) {
    cancelAnimationFrame(chargeFrame);
    chargeFrame = 0;
  }
  updateHud({ charging: false, power: 0, overcharge: 0 });
  worldRef?.setCharging(0);
}

function startCharge(): void {
  if (charging || worldRef === undefined || !worldRef.canThrow) return;
  charging = true;
  chargeStartedAt = performance.now();
  updateHud({ charging: true, power: manualPowerFor(0), overcharge: 0 });
  worldRef.setCharging(manualPowerFor(0));

  const tick = (): void => {
    if (!charging) {
      chargeFrame = 0;
      return;
    }
    const held = performance.now() - chargeStartedAt;
    const power = manualPowerFor(held);
    updateHud({ power, overcharge: manualOverchargeFor(held) });
    worldRef?.setCharging(power);
    chargeFrame = requestAnimationFrame(tick);
  };
  chargeFrame = requestAnimationFrame(tick);
}

function releaseCharge(
  overrides: {
    power?: number;
    hook?: number;
    aim?: number;
  } = {},
): void {
  if (!charging && overrides.power === undefined) return;

  const held = performance.now() - chargeStartedAt;
  const power = overrides.power ?? manualPowerFor(held);
  const overcharge = manualOverchargeFor(held);
  charging = false;
  if (chargeFrame !== 0) {
    cancelAnimationFrame(chargeFrame);
    chargeFrame = 0;
  }
  updateHud({ charging: false, power: 0, overcharge: 0 });
  worldRef?.setCharging(0);

  if (worldRef === undefined || !worldRef.canThrow) return;

  if (overrides.aim !== undefined) worldRef.setAim(overrides.aim);

  // ar-golf overcharge: holding past full power adds small directional error.
  if (
    overrides.power === undefined &&
    overcharge > 0.02 &&
    worldRef !== undefined
  ) {
    worldRef.setAim(worldRef.aim + manualAimErrorFor(held));
  }

  const thrown = worldRef.throwBall(power, overrides.hook);
  if (thrown && overcharge > 0.02 && overrides.power === undefined) {
    showToast("Overcharged — small aim error!", "warn");
  }
}

export default function App() {
  const [started, setStarted] = createSignal(false);
  const [sessionPlayers, setSessionPlayers] = createSignal<BowlingPlayer[]>([]);
  const [bootError, setBootError] = createSignal<string | null>(null);
  const [webcamOn, setWebcamOn] = createSignal(false);

  let canvas: HTMLCanvasElement | undefined;
  let world: BowlingWorld | undefined;
  let tracker: BowlingVisionTracker | undefined;
  let deleteInput: (() => void) | undefined;
  let disposed = false;
  let poseAimEnabled = false;
  let poseShuffleEnabled = false;

  const handlePoseEvent = (event: PoseThrowEvent): void => {
    if (world === undefined || world.currentMode !== "address") return;
    switch (event.type) {
      case "chargeStart":
        if (event.aim !== undefined) world.setAim(event.aim);
        startCharge();
        break;
      case "aim":
        world.setAim(event.aim);
        break;
      case "release": {
        // `releaseCharge` reads `world.aim`; set from pose first.
        world.setAim(event.aim);
        // We bypass manual power timing; the pose detector measured it.
        // Reuse releaseCharge with explicit power + hook.
        // We must mark charging first if the pose gesture itself started it.
        if (!charging) {
          charging = true;
          chargeStartedAt = performance.now();
        }
        releaseCharge({ power: event.power, hook: event.hook, aim: event.aim });
        break;
      }
      case "cancel":
        cancelCharge();
        break;
    }
  };

  const startWorld = (players: BowlingPlayer[]): void => {
    if (disposed || world !== undefined) return;
    if (canvas === undefined) {
      setBootError("The WebGL canvas was not mounted.");
      return;
    }
    try {
      world = new BowlingWorld(canvas, players);
      worldRef = world;
      world.startAudio(); // inside the Start gesture
      setSessionPlayers(players);
      setStarted(true);
      showToast("Raise your shot! Hold to charge, release to bowl.", "info");

      deleteInput = createBowlingInput(canvas, {
        onChargeStart: () => startCharge(),
        onChargeRelease: () => releaseCharge(),
        onChargeCancel: () => cancelCharge(),
        onAim: (direction) => world?.nudgeAim(direction),
        onShuffle: (direction) => world?.nudgeLanePosition(direction),
        onHook: (direction) => world?.nudgeHook(direction),
        onOrbit: (dx, dy) => world?.orbitCamera(dx, dy),
        onZoom: (delta) => world?.zoomCamera(delta),
        onCycleCamera: () => world?.cycleCamera(),
        onToggleAudio: () => {
          world?.toggleAudio();
        },
        canCharge: () => world?.canThrow ?? false,
      });
    } catch (error) {
      setBootError(
        `Could not create the WebGL world: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  };

  onSettled(() => {
    tracker = new BowlingVisionTracker({
      onStats: (stats) => {
        if (disposed) return;
        updateHud({
          visionStatus: stats.status,
          visionSource: stats.source,
          visionRate: stats.rate,
          visionLatency: stats.latencyMs,
          visionMessage:
            stats.message ??
            "Raise a hand to bowl, or use keyboard / mouse / touch.",
        });
      },
      onFrame: (landmarks) => {
        if (disposed || world === undefined) return;
        world.setPlayerPose(landmarks);
        if (landmarks !== undefined && poseAimEnabled) {
          // pose aim/shuffle drive while no other input recently used; keep
          // it simple: webcam always contributes when enabled.
        }
      },
      onPoseThrow: (events) => {
        if (disposed) return;
        for (const event of events) handlePoseEvent(event);
      },
      onShuffle: (shuffle) => {
        if (disposed || world === undefined) return;
        if (poseShuffleEnabled) world.setLanePositionNormalized(shuffle);
      },
      onAim: (aim) => {
        if (disposed || world === undefined) return;
        if (poseAimEnabled) world.setAim(aim);
      },
    });

    // If we dropped from HTTPS to HTTP to allow a LAN phone camera connection,
    // resume the pending connect automatically.
    let pendingPhoneConnect = false;
    try {
      const raw = sessionStorage.getItem("ar-bowling.pendingPhoneConnect");
      if (raw !== null) {
        sessionStorage.removeItem("ar-bowling.pendingPhoneConnect");
        const pending = JSON.parse(raw) as {
          url?: unknown;
          transport?: unknown;
        };
        if (typeof pending.url === "string") {
          const transport = pending.transport === "jpeg" ? "jpeg" : "webrtc";
          pendingPhoneConnect = true;
          poseAimEnabled = true;
          poseShuffleEnabled = true;
          setWebcamOn(true);
          void tracker.enablePhone(pending.url, transport);
        }
      }
    } catch {
      // Ignore malformed pending connect state.
    }

    if (!pendingPhoneConnect) {
      tracker.useSimulated();
    }

    return () => {
      disposed = true;
      cancelCharge();
      deleteInput?.();
      tracker?.dispose();
      tracker = undefined;
      world?.dispose();
      world = undefined;
      worldRef = undefined;
    };
  });

  return (
    <div class="app">
      <canvas class="canvas" ref={(element) => (canvas = element)} />
      <div class="shade" />

      <Show when={!started()}>
        <SetupScreen onStart={startWorld} />
      </Show>

      <Show when={started()}>
        <Hud
          onAim={(direction) => world?.nudgeAim(direction)}
          onShuffle={(direction) => world?.nudgeLanePosition(direction)}
          onShuffleSet={(amount) => {
            if (world === undefined) return;
            const current = world.laneX;
            void current;
            // Slider maps -1…1 onto shuffle range.
            world.setLanePositionNormalized(amount);
          }}
          onHook={(direction) => world?.nudgeHook(direction)}
          onChargeStart={startCharge}
          onChargeRelease={() => releaseCharge()}
          onChargeCancel={cancelCharge}
          onCycleCamera={() => world?.cycleCamera()}
          onCameraMode={(mode) => world?.setCameraMode(mode)}
          onToggleAudio={() => world?.toggleAudio()}
          onConnectPhone={(url, transport) => {
            poseAimEnabled = true;
            poseShuffleEnabled = true;
            setWebcamOn(true);
            void tracker?.enablePhone(url, transport);
          }}
          onLocalCamera={() => {
            poseAimEnabled = true;
            poseShuffleEnabled = true;
            setWebcamOn(true);
            void tracker?.enable();
          }}
          onSimulated={() => {
            poseAimEnabled = false;
            poseShuffleEnabled = false;
            setWebcamOn(false);
            tracker?.useSimulated();
          }}
          videoElement={() => tracker?.videoElement}
        />
      </Show>

      <Show when={bootError()}>
        {(error) => (
          <div class="boot-error">
            <pre>{error()}</pre>
          </div>
        )}
      </Show>
    </div>
  );
}
