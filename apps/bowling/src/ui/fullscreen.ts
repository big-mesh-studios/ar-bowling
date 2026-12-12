/**
 * Fullscreen toggling, with an optional screen-orientation lock. The HUD
 * button shares this one control, so the button's pressed state stays
 * honest (including when fullscreen is entered with the browser's own
 * affordance or the Escape key).
 *
 * Copied from the sibling voxelscape project's `/fullscreen` command: the
 * browser will only leave fullscreen through `document.exitFullscreen`, and
 * an orientation lock is refused outside fullscreen, so both are wrapped in
 * feature detection and reported rather than thrown.
 */

export type ScreenOrientation = "landscape" | "portrait";

/**
 * The part of the Screen Orientation API this uses. `lock` is absent from the
 * DOM type declarations, so the method is reached through this shape and
 * feature-detected before it is called.
 */
interface Orientable {
  lock?(orientation: ScreenOrientation): Promise<void>;
  unlock?(): void;
}

/** The document's screen orientation, or undefined where the API is absent. */
const screenOrientation = (): Orientable | undefined =>
  (screen as Screen & { orientation?: Orientable }).orientation;

/**
 * Locks the screen to `wanted`, returning whether the browser allowed it.
 * Browsers that do not implement the lock, or refuse it outside fullscreen,
 * reject or omit the method; either way the caller still has a fullscreen.
 */
const lockOrientation = async (wanted: ScreenOrientation): Promise<boolean> => {
  const api = screenOrientation();
  if (api === undefined || api.lock === undefined) return false;
  try {
    await api.lock(wanted);
    return true;
  } catch {
    return false;
  }
};

export interface FullscreenControl {
  /** Whether the document is currently fullscreen. */
  readonly active: boolean;
  enter(orientation?: ScreenOrientation): Promise<string>;
  exit(): Promise<string>;
}

export const createFullscreenControl = (): FullscreenControl => ({
  get active() {
    return document.fullscreenElement !== null;
  },
  async enter(orientation = "landscape") {
    try {
      await document.documentElement.requestFullscreen();
    } catch {
      return "full screen request failed.";
    }
    const locked = await lockOrientation(orientation);
    return locked
      ? `full screen request succeeded; ${orientation} locked.`
      : "full screen request succeeded; orientation lock unavailable.";
  },
  async exit() {
    screenOrientation()?.unlock?.();
    try {
      await document.exitFullscreen();
      return "exit fullscreen succeeded.";
    } catch {
      return "exit fullscreen failed.";
    }
  },
});

/** The control shared by the HUD's fullscreen toggle button. */
export const fullscreen: FullscreenControl = createFullscreenControl();
