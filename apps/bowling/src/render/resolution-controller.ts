/**
 * Binds the adaptive resolution scaler to the viewport, the debug console and
 * `localStorage`.
 *
 * Adaptive resolution is a workaround for a fill-rate limit, not a default:
 * the game starts at full resolution and only adapts once the player asks it
 * to, with `/resolution auto`. The choice is remembered, so a machine that
 * needed the workaround does not have to be told again next time.
 */

import type { Viewport } from "../game/viewport";
import { AdaptiveResolution } from "./adaptive-resolution";
import {
  readResolutionSetting,
  writeResolutionSetting,
  type ResolutionSetting,
} from "./resolution-setting";

export interface ResolutionControl {
  readonly scale: number;
  describe(): string;
  setAuto(): string;
  setFixed(scale: number): string;
}

export interface ResolutionController extends ResolutionControl {
  /**
   * Feeds one frame's gap from the previous frame, in milliseconds, and
   * applies any change the scaler decided on.
   */
  update(frameMs: number): void;
}

export const createResolutionController = (
  viewport: Viewport,
  storage?: Storage,
): ResolutionController => {
  const saved = readResolutionSetting(storage);
  const scaler = new AdaptiveResolution();
  if (saved === undefined) {
    // Off by default: full resolution, no adaptation.
    scaler.setFixed(1);
  } else if (saved.mode === "fixed") {
    scaler.setFixed(saved.scale);
  } else {
    scaler.setAuto();
  }

  let applied = scaler.scale;
  viewport.setResolutionScale(applied);

  const apply = (): void => {
    if (scaler.scale === applied) return;
    applied = scaler.scale;
    viewport.setResolutionScale(applied);
  };

  const setting = (): ResolutionSetting =>
    scaler.mode === "auto"
      ? { mode: "auto", scale: 1 }
      : { mode: "fixed", scale: scaler.scale };

  const remember = (): void => {
    writeResolutionSetting(setting(), storage);
  };

  return {
    get scale() {
      return scaler.scale;
    },
    describe: () => scaler.describe(),
    setAuto: () => {
      scaler.setAuto();
      apply();
      remember();
      return scaler.describe();
    },
    setFixed: (scale) => {
      scaler.setFixed(scale);
      apply();
      remember();
      return scaler.describe();
    },
    update: (frameMs) => {
      scaler.update(frameMs);
      apply();
    },
  };
};
