/**
 * Bakes the expensive, DOM-free world assets off the main thread: the
 * CSG-drilled ball, the revolved pin, and the procedural ball/lane textures.
 *
 * The main thread still assembles the scene and compiles shaders, but the
 * parts that used to freeze the page for a second — CSG evaluation and
 * perlin texture generation — no longer block input or the loading bar.
 */

import { pinMesh } from "@ar-bowling/geometry";
import { ballWithFingerHoles, swirlPixels } from "./ball-mesh";
import {
  APPROACH_WOOD_OPTIONS,
  LANE_WOOD_OPTIONS,
  woodPixels,
} from "./alley-textures";
import {
  assetTransferables,
  toMeshData,
  type AssetRequest,
  type AssetResponse,
  type BakedAssets,
} from "./asset-protocol";

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<AssetRequest>) => void) | null;
  postMessage(message: AssetResponse, transfer?: Transferable[]): void;
};

const post = (message: AssetResponse, transfer?: Transferable[]): void => {
  if (transfer === undefined) {
    scope.postMessage(message);
  } else {
    scope.postMessage(message, transfer);
  }
};

scope.onmessage = (event: MessageEvent<AssetRequest>): void => {
  if (event.data.type !== "bake") return;

  try {
    post({
      type: "progress",
      phase: "Carving the ball",
      detail: "Drilling three finger holes with CSG",
      value: 0.02,
    });
    const ball = toMeshData(ballWithFingerHoles());

    post({
      type: "progress",
      phase: "Revolving the pins",
      detail: "Turning the profile into a pin mesh",
      value: 0.46,
    });
    const pin = pinMesh();

    post({
      type: "progress",
      phase: "Painting the lane",
      detail: "Perlin grain, board seams, and gloss",
      value: 0.56,
    });
    const laneWood = woodPixels(LANE_WOOD_OPTIONS, (done, total) => {
      post({
        type: "progress",
        phase: "Painting the lane",
        detail: `${Math.round((done / total) * 100)}% of the boards`,
        value: 0.56 + 0.28 * (done / total),
      });
    });

    post({
      type: "progress",
      phase: "Painting the approach",
      detail: "Finishing the run-up boards",
      value: 0.86,
    });
    const approachWood = woodPixels(APPROACH_WOOD_OPTIONS, (done, total) => {
      post({
        type: "progress",
        phase: "Painting the approach",
        detail: `${Math.round((done / total) * 100)}% of the run-up`,
        value: 0.86 + 0.12 * (done / total),
      });
    });

    post({
      type: "progress",
      phase: "Tinting the ball",
      detail: "Rendering the swirly perlin ball texture",
      value: 0.98,
    });
    const swirl = swirlPixels();

    const assets: BakedAssets = { ball, pin, laneWood, approachWood, swirl };
    post({ type: "done", assets }, assetTransferables(assets));
  } catch (error) {
    post({
      type: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
