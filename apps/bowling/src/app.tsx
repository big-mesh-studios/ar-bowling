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
import { primeAudio } from "./game/audio";
import type {
  AssetRequest,
  AssetResponse,
  BakedAssets,
} from "./game/asset-protocol";
import { BowlingVisionTracker } from "./vision/tracker";
import { shuffleFromPose, type PoseThrowEvent } from "@ar-bowling/vision";
import { Hud } from "./ui/Hud";
import { LoadingScreen } from "./ui/LoadingScreen";
import { SetupScreen } from "./ui/SetupScreen";
import { Console } from "./ui/Console";
import {
  createBowlingCommands,
  type ResolutionControl,
} from "./ui/console-commands";
import { fullscreen } from "./ui/fullscreen";
import { showToast, updateHud } from "./ui/state";
import type { ThrowStep } from "./ui/state";

let charging = false;
let chargeStartedAt = 0;
let chargeFrame = 0;
let chargeLoft = 0;
let worldRef: BowlingWorld | undefined;
let throwStep: ThrowStep = "position";

// Easter egg: upward pointer movement during the power charge gives the ball a
// lofted release so it can bounce down the lane. Scales linearly with upward
// pointer/finger travel during the charge.
const CHARGE_LOFT_PER_PX = 0.045;
const MAX_CHARGE_LOFT = 8;

const setThrowStep = (step: ThrowStep): void => {
  throwStep = step;
  updateHud({ throwStep: step });
};

function cancelCharge(): void {
  if (!charging) return;
  charging = false;
  if (chargeFrame !== 0) {
    cancelAnimationFrame(chargeFrame);
    chargeFrame = 0;
  }
  chargeLoft = 0;
  updateHud({ charging: false, power: 0, overcharge: 0 });
  worldRef?.setCharging(0);
}

function startCharge(): void {
  if (charging || worldRef === undefined || !worldRef.canThrow) return;
  if (throwStep !== "power") return;
  charging = true;
  chargeStartedAt = performance.now();
  chargeLoft = 0;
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
  const loft = overrides.power === undefined ? chargeLoft : 0;
  charging = false;
  chargeLoft = 0;
  if (chargeFrame !== 0) {
    cancelAnimationFrame(chargeFrame);
    chargeFrame = 0;
  }
  updateHud({ charging: false, power: 0, overcharge: 0 });
  worldRef?.setCharging(0);

  if (worldRef === undefined || !worldRef.canThrow) return;

  if (overrides.aim !== undefined) worldRef.setAim(overrides.aim);

  // ar-golf overcharge: holding past full power adds small directional error.
  if (overrides.power === undefined && overcharge > 0.02) {
    worldRef.setAim(worldRef.aim + manualAimErrorFor(held));
  }

  const thrown = worldRef.throwBall(power, overrides.hook, loft);
  if (thrown) {
    setThrowStep("position");
    if (overcharge > 0.02 && overrides.power === undefined) {
      showToast("Overcharged — small aim error!", "warn");
    }
  }
}

export default function App() {
  const [started, setStarted] = createSignal(false);
  const [loading, setLoading] = createSignal(false);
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

  let worker: Worker | undefined;
  let assets: BakedAssets | undefined;
  let assetsPromise: Promise<BakedAssets> | undefined;
  let resolveAssets: ((assets: BakedAssets) => void) | undefined;
  let rejectAssets: ((error: Error) => void) | undefined;

  // The console exists before the world does, so it reaches through a proxy
  // rather than taking a controller that is not there yet.
  const resolutionControl: ResolutionControl = {
    get scale() {
      return world?.resolutionControl.scale ?? 1;
    },
    describe: () =>
      world?.resolutionControl.describe() ?? "resolution: still loading",
    setAuto: () => world?.resolutionControl.setAuto() ?? "still loading",
    setFixed: (scale) =>
      world?.resolutionControl.setFixed(scale) ?? "still loading",
  };
  const commands = createBowlingCommands(resolutionControl, fullscreen);

  const afterPaint = (): Promise<void> =>
    new Promise((resolve) => {
      requestAnimationFrame(() => setTimeout(resolve, 0));
    });

  const handlePoseEvent = (event: PoseThrowEvent): void => {
    if (world === undefined || world.currentMode !== "address") return;
    switch (event.type) {
      case "chargeStart":
        if (event.aim !== undefined) world.setAim(event.aim);
        // Pose bypasses manual staging.
        setThrowStep("power");
        startCharge();
        break;
      case "aim":
        world.setAim(event.aim);
        break;
      case "release": {
        // `releaseCharge` reads `world.aim`; set from pose first.
        world.setAim(event.aim);
        setThrowStep("power");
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

  const canInteract = (): boolean =>
    world?.canThrow === true && !charging && world.currentMode === "address";

  const confirmStep = (): void => {
    if (!canInteract()) return;
    if (throwStep === "position") setThrowStep("aim");
    else if (throwStep === "aim") setThrowStep("power");
  };

  const backStep = (): void => {
    if (charging) {
      cancelCharge();
      return;
    }
    if (world?.currentMode !== "address") return;
    if (throwStep === "power") setThrowStep("aim");
    else if (throwStep === "aim") setThrowStep("position");
  };

  const handleMove = (dx: number, _dy: number): void => {
    if (world === undefined || world.currentMode !== "address" || charging) return;
    if (throwStep === "position") {
      // Drag right = move right. Scale px -> meters.
      world.setLanePosition(world.laneX + dx * 0.0035);
    } else if (throwStep === "aim") {
      // Drag right = aim right.
      world.setAim(world.aim + dx * 0.0022);
    }
    // power step: movement ignored (hold to charge)
  };

  const installInput = (): void => {
    if (canvas === undefined || deleteInput !== undefined) return;
    deleteInput = createBowlingInput(canvas, {
      canInteract,
      getStep: () => throwStep,
      onMove: handleMove,
      onConfirmStep: confirmStep,
      onBack: backStep,
      onChargeStart: () => startCharge(),
      onChargeRelease: () => releaseCharge(),
      onChargeCancel: () => cancelCharge(),
      onChargeMove: (_dx, dy) => {
        if (!charging) return;
        // Negative dy = pointer moved up; accumulate as loft (easter egg).
        chargeLoft = Math.max(0, Math.min(MAX_CHARGE_LOFT, chargeLoft - dy * CHARGE_LOFT_PER_PX));
      },
      onOrbit: (dx, dy) => world?.orbitCamera(dx, dy),
      onZoom: (delta) => world?.zoomCamera(delta),
      onCycleCamera: () => world?.cycleCamera(),
      onToggleAudio: () => {
        world?.toggleAudio();
      },
    });
  };

  const enterGame = async (players: BowlingPlayer[]): Promise<void> => {
    if (disposed || world !== undefined || canvas === undefined) return;
    try {
      // Let the loading screen paint before either the worker result is
      // wrapped or the world is assembled.
      await afterPaint();
      const baked = assets ?? (await assetsPromise);
      if (disposed || baked === undefined) return;

      updateHud({
        loadingPhase: "Building the alley",
        loadingDetail: "Assembling the ten-lane bank",
        loadingProgress: 0.96,
        ready: true,
      });
      await afterPaint();
      if (disposed) return;

      world = new BowlingWorld(canvas, players, baked);
      worldRef = world;
      updateHud({
        loadingPhase: "Warming up the shaders",
        loadingDetail: "Compiling the first materials",
        loadingProgress: 0.96,
        ready: true,
      });
      await afterPaint();
      if (disposed) return;

      // Compile materials in batches, yielding between them; this is what keeps
      // the loading bar alive on a machine with a cold shader cache.
      await world.warmShaders((done, total) => {
        updateHud({
          loadingProgress: 0.96 + 0.03 * (done / total),
          loadingDetail: `${done} of ${total} materials`,
        });
      });
      if (disposed) return;

      updateHud({
        loadingPhase: "Drawing the first frame",
        loadingDetail: "Presenting the alley",
        loadingProgress: 0.99,
        ready: true,
      });
      world.start();

      // Stay on the loading bar until WebGL has actually drawn the first
      // frame; shader compilation happens inside that draw.
      await world.firstFrame;
      if (disposed) return;

      // The AudioContext was already created and resumed inside the click;
      // this only starts the sounds.
      world.startAudio();
      setSessionPlayers(players);
      setStarted(true);
      setLoading(false);
      setThrowStep("position");
      updateHud({ loading: false, loadingProgress: 1, ready: false });
      showToast("Drag to position, click to confirm. Then aim, then hold to throw.", "info");
      installInput();
    } catch (error) {
      setLoading(false);
      setBootError(
        `Could not create the WebGL world: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  };

  const startWorld = (players: BowlingPlayer[]): void => {
    if (disposed || world !== undefined) return;
    if (canvas === undefined) {
      setBootError("The WebGL canvas was not mounted.");
      return;
    }

    // The click is the only chance to create/resume the audio context on
    // browsers that enforce a gesture; the world itself waits for a paint.
    primeAudio();
    setStarted(true);
    setLoading(true);
    updateHud({
      loading: true,
      loadingProgress: 0.01,
      loadingPhase: "Preparing the lanes",
      loadingDetail: "Starting the asset worker",
      ready: false,
    });
    requestAnimationFrame(() => {
      void enterGame(players);
    });
  };

  onSettled(() => {
    // Start baking immediately, while the player fills in the setup screen.
    // If they click Start before it finishes, the loading screen shows the
    // worker's progress rather than freezing the page.
    assetsPromise = new Promise<BakedAssets>((resolve, reject) => {
      resolveAssets = resolve;
      rejectAssets = reject;
    });
    // The start handler may never run (the player just closes the tab); keep
    // the rejection from surfacing as an unhandled promise.
    void assetsPromise.catch(() => undefined);

    try {
      worker = new Worker(new URL("./game/asset-worker.ts", import.meta.url), {
        type: "module",
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      rejectAssets?.(new Error(message));
      setBootError(`Could not start the asset worker: ${message}`);
    }

    if (worker !== undefined) {
      worker.onmessage = (event: MessageEvent<AssetResponse>) => {
        const message = event.data;
        if (message.type === "progress") {
          updateHud({
            loadingProgress: Math.min(0.95, message.value * 0.95),
            loadingPhase: message.phase,
            loadingDetail: message.detail,
          });
          return;
        }
        if (message.type === "done") {
          assets = message.assets;
          resolveAssets?.(message.assets);
          resolveAssets = undefined;
          rejectAssets = undefined;
          worker?.terminate();
          worker = undefined;
          updateHud({
            loadingProgress: 0.95,
            loadingPhase: "Lane ready",
            loadingDetail: "Waiting for the first frame",
            ready: true,
          });
          return;
        }
        const error = new Error(message.message);
        rejectAssets?.(error);
        resolveAssets = undefined;
        rejectAssets = undefined;
        worker?.terminate();
        worker = undefined;
        setBootError(`Could not bake the lane assets: ${message.message}`);
      };

      worker.onerror = (event) => {
        const error = new Error(event.message || "The asset worker crashed.");
        rejectAssets?.(error);
        resolveAssets = undefined;
        rejectAssets = undefined;
        setBootError(error.message);
      };

      worker.postMessage({ type: "bake" } satisfies AssetRequest);
    }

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

    tracker.useSimulated();

    return () => {
      disposed = true;
      cancelCharge();
      deleteInput?.();
      tracker?.dispose();
      tracker = undefined;
      worker?.terminate();
      worker = undefined;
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

      <Show when={started() && loading()}>
        <LoadingScreen />
      </Show>

      <Show when={started() && !loading()}>
        <Hud
          onConfirmStep={confirmStep}
          onBackStep={backStep}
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

      <Console commander={commands} />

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
