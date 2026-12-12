/** The messages exchanged with the MediaPipe pose worker. */

import type { PoseLandmark } from "@ar-bowling/vision";

export interface LoadRequest {
  readonly type: "load";
  readonly modelUrl: string;
}

export interface DetectRequest {
  readonly type: "detect";
  readonly id: number;
  /** Capture time in milliseconds since the tracker started. */
  readonly t: number;
  readonly bitmap: ImageBitmap;
}

export type PoseWorkerRequest = LoadRequest | DetectRequest;

export type PoseDelegate = "GPU" | "CPU";

export type PoseWorkerResponse =
  | {
      readonly type: "progress";
      readonly phase: string;
      readonly loaded: number;
      readonly total: number;
    }
  | {
      readonly type: "ready";
      readonly loadMs: number;
      readonly delegate: PoseDelegate;
    }
  | { readonly type: "unavailable"; readonly reason: string }
  | {
      readonly type: "result";
      readonly id: number;
      readonly t: number;
      readonly ms: number;
      readonly landmarks: readonly PoseLandmark[];
      readonly delegate: PoseDelegate;
    }
  | {
      readonly type: "error";
      readonly id: number;
      readonly message: string;
    };
