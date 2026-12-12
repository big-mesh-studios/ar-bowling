/**
 * MediaPipe Pose Landmarker inference worker.
 *
 * MediaPipe's web tasks run synchronously on the calling thread. Running the
 * model here keeps the game's WebGL loop smooth: the main thread only draws
 * the video into a small OffscreenCanvas and transfers one ImageBitmap at a
 * time. MediaPipe performs the detection and returns 33 body landmarks.
 *
 * The wasm loader and binary are imported as Vite asset URLs, so the same code
 * works on the dev server and under the GitHub Pages sub-path. The `.task`
 * model is downloaded by `pnpm pose:assets` and fetched here with progress.
 *
 * Every failure posts `unavailable` (load) or `error` (detect). The tracker
 * treats both as a reason to stay in simulated mode; the game never blocks on
 * vision.
 */

import { PoseLandmarker } from "@mediapipe/tasks-vision";
import wasmLoaderPath from "@mediapipe/tasks-vision/vision_wasm_module_internal.js?url";
import wasmBinaryPath from "@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url";
import type {
  DetectRequest,
  LoadRequest,
  PoseDelegate,
  PoseWorkerRequest,
  PoseWorkerResponse,
} from "./pose-protocol";

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<PoseWorkerRequest>) => void) | null;
  postMessage(message: PoseWorkerResponse, transfer?: Transferable[]): void;
};

const post = (message: PoseWorkerResponse): void => scope.postMessage(message);

const wasmFileset = { wasmLoaderPath, wasmBinaryPath };
const MODEL_MIN_BYTES = 1_000_000;

let landmarker: PoseLandmarker | undefined;
let delegate: PoseDelegate = "GPU";
let lastTimestamp = Number.NEGATIVE_INFINITY;
let loadStartedAt = 0;

const fetchWithProgress = async (
  url: string,
  phase: string,
): Promise<ArrayBuffer> => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${phase}: HTTP ${response.status} for ${url}`);
  }

  const total = Number(response.headers.get("content-length") ?? "0");
  if (response.body === null) return response.arrayBuffer();

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  let lastPosted = 0;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    // Throttle progress messages; the model is ~6 MB and this runs once.
    if (loaded - lastPosted >= 524_288) {
      lastPosted = loaded;
      post({ type: "progress", phase, loaded, total });
    }
  }
  post({ type: "progress", phase, loaded, total });

  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes.buffer;
};

const createLandmarker = async (
  model: Uint8Array,
  nextDelegate: PoseDelegate,
): Promise<PoseLandmarker> =>
  PoseLandmarker.createFromOptions(wasmFileset, {
    baseOptions: {
      modelAssetBuffer: model,
      delegate: nextDelegate,
    },
    runningMode: "VIDEO",
    numPoses: 1,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
    outputSegmentationMasks: false,
  });

const load = async (request: LoadRequest): Promise<void> => {
  loadStartedAt = performance.now();
  post({
    type: "progress",
    phase: "Loading pose model",
    loaded: 0,
    total: 1,
  });

  const modelBytes = await fetchWithProgress(
    request.modelUrl,
    "Loading pose model",
  );
  if (modelBytes.byteLength < MODEL_MIN_BYTES) {
    throw new Error(
      `Pose model is only ${modelBytes.byteLength} bytes — did the asset download fail?`,
    );
  }
  const model = new Uint8Array(modelBytes);

  try {
    landmarker = await createLandmarker(model, "GPU");
    delegate = "GPU";
  } catch (error) {
    // OffscreenCanvas WebGL2 is unavailable on some browsers. The CPU
    // delegate still uses the wasm graph but avoids the GPU-only path.
    post({
      type: "progress",
      phase: "GPU unavailable, retrying CPU",
      loaded: 1,
      total: 1,
    });
    landmarker = await createLandmarker(model, "CPU");
    delegate = "CPU";
    void error;
  }

  post({
    type: "ready",
    loadMs: Math.round(performance.now() - loadStartedAt),
    delegate,
  });
};

const detect = (request: DetectRequest): void => {
  if (landmarker === undefined) {
    request.bitmap.close();
    post({
      type: "error",
      id: request.id,
      message: "Pose landmarker is not loaded",
    });
    return;
  }

  const startedAt = performance.now();
  // MediaPipe requires strictly increasing timestamps in VIDEO mode. Capture
  // time normally advances in 80–100 ms steps; the guard only matters when two
  // frames land in the same millisecond.
  const timestamp = Math.max(request.t, lastTimestamp + 1);
  lastTimestamp = timestamp;

  try {
    const result = landmarker.detectForVideo(request.bitmap, timestamp);
    post({
      type: "result",
      id: request.id,
      t: request.t,
      ms: Math.round(performance.now() - startedAt),
      landmarks: result.landmarks[0] ?? [],
      delegate,
    });
  } catch (error) {
    post({
      type: "error",
      id: request.id,
      message: error instanceof Error ? error.message : String(error),
    });
  } finally {
    request.bitmap.close();
  }
};

scope.onmessage = (event: MessageEvent<PoseWorkerRequest>): void => {
  const request = event.data;

  if (request.type === "load") {
    void load(request).catch((error: unknown) => {
      post({
        type: "unavailable",
        reason: error instanceof Error ? error.message : String(error),
      });
    });
    return;
  }

  if (request.type === "detect") detect(request);
};
