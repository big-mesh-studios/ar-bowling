/**
 * The canvas, renderer, scene and camera, plus the resize bookkeeping that
 * keeps them agreeing with each other.
 *
 * The canvas backing store is in device pixels and the CSS size is in layout
 * pixels. Multiply by the device ratio, clamp the ratio, and let a
 * ResizeObserver — not a window resize listener — decide when the box changed.
 */

import {
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
  type Color,
} from "@random-mesh/rmsl/scene";

export const FOV_Y = 46;

export interface Viewport {
  readonly renderer: WebGLRenderer;
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  setBackground(colour: Color | number): void;
  /**
   * Sets the fraction of the display resolution the canvas draws at. The CSS
   * size stays full-screen, so the browser scales the result up; this is the
   * lever adaptive resolution pulls when fill rate is the limit.
   */
  setResolutionScale(scale: number): void;
  dispose(): void;
}

const MIN_RESOLUTION_SCALE = 0.1;

export const createViewport = (
  canvas: HTMLCanvasElement,
  maxPixelRatio = 2,
): Viewport => {
  const renderer = new WebGLRenderer(canvas, {
    antialias: true,
    depth: true,
  });
  const scene = new Scene();
  const camera = new PerspectiveCamera(FOV_Y, 1, 0.25, 2400);
  camera.position.set(0, 30, 30);
  let resolutionScale = 1;

  const sizeTo = (): void => {
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, maxPixelRatio);
    const width = Math.max(1, Math.round(rect.width * ratio * resolutionScale));
    const height = Math.max(
      1,
      Math.round(rect.height * ratio * resolutionScale),
    );
    if (canvas.width !== width || canvas.height !== height) {
      renderer.setSize(width, height);
    }
    if (rect.height > 0) {
      camera.aspect = rect.width / rect.height;
      camera.updateProjectionMatrix();
    }
  };

  const viewport: Viewport = {
    renderer,
    scene,
    camera,
    setBackground(colour) {
      renderer.setClearColor(colour, 1);
    },
    setResolutionScale(scale) {
      const clamped = Math.min(
        1,
        Math.max(MIN_RESOLUTION_SCALE, Number.isFinite(scale) ? scale : 1),
      );
      if (clamped === resolutionScale) return;
      resolutionScale = clamped;
      sizeTo();
    },
    dispose() {
      observer.disconnect();
      renderer.setAnimationLoop(null);
      renderer.dispose();
    },
  };

  const observer = new ResizeObserver(sizeTo);
  observer.observe(canvas);
  sizeTo();

  return viewport;
};
