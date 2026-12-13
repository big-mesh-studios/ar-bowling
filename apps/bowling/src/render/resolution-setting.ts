/**
 * Remembers the render-resolution choice between sessions. Only the setting is
 * stored: in auto mode the scale itself is whatever the current hardware can
 * hold, so pinning a measured value from last time would be exactly the wrong
 * thing to restore.
 */

import type { ResolutionMode } from "./adaptive-resolution";

export interface ResolutionSetting {
  readonly mode: ResolutionMode;
  readonly scale: number;
}

export const RESOLUTION_STORAGE_KEY = "ar-bowling.render-resolution";

/** The browser's localStorage, or undefined where it is unavailable. */
const browserStorage = (): Storage | undefined => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
};

const clampScale = (scale: number): number => Math.min(1, Math.max(0.1, scale));

export const readResolutionSetting = (
  storage: Storage | undefined = browserStorage(),
): ResolutionSetting | undefined => {
  if (storage === undefined) return undefined;
  try {
    const raw = storage.getItem(RESOLUTION_STORAGE_KEY);
    if (raw === null) return undefined;
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return undefined;
    const record = value as {
      readonly mode?: unknown;
      readonly scale?: unknown;
    };
    if (record.mode === "auto") {
      return { mode: "auto", scale: 1 };
    }
    if (
      record.mode === "fixed" &&
      typeof record.scale === "number" &&
      Number.isFinite(record.scale)
    ) {
      return { mode: "fixed", scale: clampScale(record.scale) };
    }
    return undefined;
  } catch {
    return undefined;
  }
};

export const writeResolutionSetting = (
  setting: ResolutionSetting,
  storage: Storage | undefined = browserStorage(),
): void => {
  if (storage === undefined) return;
  try {
    storage.setItem(RESOLUTION_STORAGE_KEY, JSON.stringify(setting));
  } catch {
    // Private browsing and storage-full are not reasons to stop rendering.
  }
};
