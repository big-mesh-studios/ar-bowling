/** What the pose worker and tracker exchange. */

/**
 * One MediaPipe pose landmark, normalised to `0…1` on each image axis.
 * `visibility` / `presence` are the model's confidence the joint is in frame.
 */
export interface PoseLandmark {
  readonly x: number;
  readonly y: number;
  readonly z?: number;
  readonly visibility?: number;
  readonly presence?: number;
}

export interface PoseDetection {
  /** Milliseconds since the tracker started. */
  readonly t: number;
  /** 33 landmarks for the first pose, or empty. */
  readonly landmarks: readonly PoseLandmark[];
  readonly inferenceMs?: number;
}

export type VisionStatus = "off" | "loading" | "ready" | "simulated" | "error";
export type CameraSource = "none" | "local" | "phone" | "simulated";

export interface TrackerStats {
  readonly status: VisionStatus;
  readonly source: CameraSource;
  /** Effective detection rate, frames per second. */
  readonly rate: number;
  readonly latencyMs: number;
  readonly message?: string;
}

// MediaPipe Pose Landmarker landmark indices (33-point skeleton).
export const LEFT_SHOULDER = 11;
export const RIGHT_SHOULDER = 12;
export const LEFT_WRIST = 15;
export const RIGHT_WRIST = 16;
export const LEFT_HIP = 23;
export const RIGHT_HIP = 24;
