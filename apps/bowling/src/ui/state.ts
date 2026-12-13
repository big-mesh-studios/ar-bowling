/**
 * The HUD's one window into the game, Solid-signal style.
 *
 * The world (an animation loop, not a component) publishes here at HUD
 * cadence; the HUD reads a single signal. Solid 2 rules: setters called from
 * event handlers / animation loop, never component bodies or memos.
 */

import { createSignal } from "solid-js";
import type { PlayerSnapshot } from "@ar-bowling/engine";

export type ToastTone = "info" | "warn" | "good";

export interface ToastMessage {
  readonly id: number;
  readonly text: string;
  readonly tone: ToastTone;
}

export type VisionStatus = "off" | "loading" | "ready" | "simulated" | "error";
export type CameraSource = "none" | "local" | "phone" | "simulated";
export type ThrowStep = "position" | "aim" | "power";

export interface HudState {
  readonly playerName: string;
  readonly playerIndex: number;
  readonly playerCount: number;
  readonly playerBumpers: boolean;

  readonly frame: number; // 1…10
  readonly rollInFrame: number;
  readonly pinsStanding: number;
  readonly pinRack: readonly boolean[];
  readonly mode: "address" | "rolling" | "settle" | "finished";
  readonly throwStep: ThrowStep;
  readonly message: string;

  readonly scoreboard: readonly PlayerSnapshot[];
  readonly score: number;

  readonly aimDegrees: number;
  readonly lanePosition: number; // meters across foul line
  readonly shuffleLimit: number;
  readonly hook: number; // -1…1
  readonly cameraMode: "address" | "chase" | "pinDeck";
  readonly charging: boolean;
  readonly power: number; // 0…1
  readonly overcharge: number;

  readonly visionStatus: VisionStatus;
  readonly visionSource: CameraSource;
  readonly visionRate: number;
  readonly visionLatency: number;
  readonly visionMessage: string;

  readonly audioMuted: boolean;
  readonly toast: ToastMessage | null;
  readonly final: boolean;
  readonly fps: number;

  /** Asset baking / world construction progress, shown after Start. */
  readonly loading: boolean;
  readonly loadingProgress: number;
  readonly loadingPhase: string;
  readonly loadingDetail: string;
  readonly ready: boolean;
}

const initialHud = (): HudState => ({
  playerName: "Player 1",
  playerIndex: 0,
  playerCount: 1,
  playerBumpers: false,
  frame: 1,
  rollInFrame: 1,
  pinsStanding: 10,
  pinRack: Array.from({ length: 10 }, () => true),
  mode: "address",
  throwStep: "position",
  message: "",
  scoreboard: [],
  score: 0,
  aimDegrees: 0,
  lanePosition: 0,
  shuffleLimit: 0.4,
  hook: 0,
  cameraMode: "address",
  charging: false,
  power: 0,
  overcharge: 0,
  visionStatus: "off",
  visionSource: "none",
  visionRate: 0,
  visionLatency: 0,
  visionMessage: "Connect your webcam, or bowl with keyboard / mouse / touch.",
  audioMuted: false,
  toast: null,
  final: false,
  fps: 0,
  loading: false,
  loadingProgress: 0,
  loadingPhase: "Preparing the lanes",
  loadingDetail: "Warming up the geometry",
  ready: false,
});

const [hudSignal, setHudSignal] = createSignal<HudState>(initialHud());

/** Read the HUD snapshot. Call inside JSX so reads are tracked. */
export const hud = hudSignal;

export const updateHud = (patch: Partial<HudState>): void => {
  setHudSignal((previous) => ({ ...previous, ...patch }));
};

let toastId = 0;

export const showToast = (text: string, tone: ToastTone = "info"): void => {
  toastId += 1;
  const id = toastId;
  updateHud({ toast: { id, text, tone } });
  if (typeof window !== "undefined") {
    window.setTimeout(() => {
      if (hudSignal().toast?.id === id) updateHud({ toast: null });
    }, 4200);
  }
};

export const clearToast = (): void => updateHud({ toast: null });
