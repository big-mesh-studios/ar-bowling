/**
 * Main-thread pose tracker for bowling.
 *
 * MediaPipe Pose Landmarker runs in a dedicated module worker. Every ~80 ms
 * the tracker draws the current video frame into a small offscreen canvas
 * and hands the worker one ImageBitmap. The 33 body landmarks feed:
 *   - arm-raised/lowered throw detection (`PoseThrowDetector`),
 *   - aim + shuffle + power + hook extraction,
 *   - avatar mirroring.
 *
 * Nothing blocks the game. Missing model, denied camera, browser without
 * OffscreenCanvas/WebGL, or worker crash leaves keyboard / mouse / touch
 * playing, with webcam simply inactive.
 */

import {
  PoseThrowDetector,
  shuffleFromPose,
  type CameraSource,
  type PoseLandmark,
  type PoseThrowEvent,
  type TrackerStats,
  type VisionStatus,
} from "@ar-bowling/vision";
import {
  connectPhoneCamera,
  PhoneCameraError,
  type PhoneCameraConnection,
  type PhoneTransport,
} from "../camera/phone-camera";
import { PoseWorker, type PoseFrame } from "./pose-worker-client";

export interface BowlingVisionHandlers {
  onStats?(stats: TrackerStats): void;
  onFrame?(landmarks: readonly PoseLandmark[] | undefined): void;
  onPoseThrow?(events: PoseThrowEvent[]): void;
  onShuffle?(shuffle: number): void;
  onAim?(aim: number): void;
}

const CAPTURE_WIDTH = 256;
const CAPTURE_HEIGHT = 192;
const SAMPLE_INTERVAL_MS = 80;
const MAX_FAILURES = 4;
const MODEL_FILE = "mediapipe/pose_landmarker_lite.task";

const messageFor = (status: VisionStatus): string => {
  switch (status) {
    case "loading":
      return "Loading the pose model…";
    case "ready":
      return "Pose tracking is live. Raise a hand to bowl.";
    case "simulated":
      return "Simulated — keyboard, mouse and touch are ready.";
    case "error":
      return "Pose tracking could not start. Keyboard / mouse / touch still work.";
    default:
      return "Connect your webcam, or bowl with keyboard / mouse / touch.";
  }
};

export class BowlingVisionTracker {
  private readonly detector = new PoseThrowDetector();
  private mode: VisionStatus = "off";
  private rate = 0;
  private latency = 0;
  private message = messageFor("off");
  private sourceKind: CameraSource = "none";

  private worker: PoseWorker | undefined;
  private sourceToken = 0;
  private video: HTMLVideoElement | undefined;
  private stream: MediaStream | undefined;
  private phone: PhoneCameraConnection | undefined;
  private phoneTransport: PhoneTransport | undefined;
  private capture: HTMLCanvasElement | undefined;
  private context: CanvasRenderingContext2D | null = null;
  private offscreen: OffscreenCanvas | undefined;
  private offscreenContext: OffscreenCanvasRenderingContext2D | null = null;

  private sampleTimer = 0;
  private simulateTimer = 0;
  private busy = false;
  private failures = 0;
  private startedAt = 0;
  private readonly resultTimes: number[] = [];
  private readonly latencies: number[] = [];
  private latestLandmarks: readonly PoseLandmark[] = [];

  constructor(private readonly handlers: BowlingVisionHandlers = {}) {}

  get status(): VisionStatus {
    return this.mode;
  }

  get stats(): TrackerStats {
    return {
      status: this.mode,
      source: this.sourceKind,
      rate: Math.round(this.rate * 10) / 10,
      latencyMs: Math.round(this.latency),
      message: this.message,
    };
  }

  get videoElement(): HTMLVideoElement | undefined {
    return this.video;
  }

  /** Connect this PC's webcam and start pose worker. */
  async enable(): Promise<VisionStatus> {
    this.stopSimulatedIdle();
    this.stopSource();
    const token = this.sourceToken;
    this.sourceKind = "local";
    this.setStatus("loading", "Requesting this PC's webcam…");

    if (
      typeof navigator === "undefined" ||
      navigator.mediaDevices?.getUserMedia === undefined
    ) {
      this.failToSimulated("No webcam available on this PC.");
      return this.mode;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: "user",
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
      });
      if (token !== this.sourceToken) {
        for (const track of stream.getTracks()) track.stop();
        return this.mode;
      }
      this.stream = stream;
      this.video = this.createVideo(stream);
      await this.video.play().catch(() => undefined);
    } catch (error) {
      if (token !== this.sourceToken) return this.mode;
      this.failToSimulated(
        `Webcam unavailable: ${
          error instanceof Error ? error.message : String(error)
        }. Keyboard / mouse / touch still work.`,
      );
      return this.mode;
    }

    return this.startForVideo(token);
  }

  /**
   * Connects to the Android phone camera at `baseUrl` (for example
   * `http://192.168.1.42:8765`).
   */
  async enablePhone(
    baseUrl: string,
    transport: PhoneTransport = "webrtc",
  ): Promise<VisionStatus> {
    this.stopSimulatedIdle();
    this.stopSource();
    const token = this.sourceToken;
    this.sourceKind = "phone";
    this.setStatus("loading", "Connecting to the phone camera…");

    let connection: PhoneCameraConnection;
    try {
      connection = await connectPhoneCamera(baseUrl, {
        transport,
        onStateChange: (state) => this.handlePhoneState(state),
      });
    } catch (error) {
      if (token !== this.sourceToken) return this.mode;
      const detail =
        error instanceof PhoneCameraError
          ? error.message
          : `Could not connect to the phone camera: ${
              error instanceof Error ? error.message : String(error)
            }`;
      const hint =
        transport === "webrtc"
          ? " If WebRTC stalls, try the JPEG fallback button."
          : "";
      this.failToSimulated(`${detail}${hint}`);
      return this.mode;
    }

    if (token !== this.sourceToken) {
      connection.close();
      return this.mode;
    }

    this.phone = connection;
    this.phoneTransport = connection.transport;
    this.stream = connection.stream;
    this.video = this.createVideo(connection.stream);
    await this.video.play().catch(() => undefined);

    return this.startForVideo(token);
  }

  /** Release any source; keyboard/mouse/touch keep working. */
  useSimulated(): void {
    this.stopSource();
    this.stopSimulatedIdle();
    this.sourceKind = "simulated";
    this.setStatus("simulated", messageFor("simulated"));
  }

  dispose(): void {
    this.stopSource();
    this.stopSimulatedIdle();
  }

  private setStatus(status: VisionStatus, message: string): void {
    this.mode = status;
    this.message = message;
    if (status !== "ready" && status !== "loading") this.rate = 0;
    this.handlers.onStats?.(this.stats);
  }

  private createVideo(stream: MediaStream): HTMLVideoElement {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.srcObject = stream;
    video.style.position = "fixed";
    video.style.left = "-10px";
    video.style.top = "-10px";
    video.style.width = "2px";
    video.style.height = "2px";
    video.style.opacity = "0";
    video.style.pointerEvents = "none";
    document.body.appendChild(video);
    return video;
  }

  private startForVideo(token: number): Promise<VisionStatus> {
    this.createCaptureCanvas();
    const modelUrl = new URL(MODEL_FILE, document.baseURI).href;
    const worker = new PoseWorker({
      onProgress: (phase, loaded, total) => {
        if (this.worker !== worker) return;
        const percent =
          total > 0 ? ` · ${Math.round((loaded / total) * 100)}%` : "";
        this.setStatus("loading", `${phase}${percent}`);
      },
    });
    this.worker = worker;
    this.setStatus("loading", messageFor("loading"));

    const readyMessage =
      this.sourceKind === "phone"
        ? `Phone camera connected${this.phoneTransport === "jpeg" ? " (JPEG fallback)" : ""}. Pose tracking is live.`
        : "Webcam connected. Pose tracking is live.";

    return worker
      .start(modelUrl)
      .then((ready) => {
        if (this.worker !== worker || token !== this.sourceToken)
          return this.mode;
        this.failures = 0;
        this.startedAt = performance.now();
        this.setStatus("ready", `${readyMessage} (${ready.delegate})`);
        this.startSamplingLoop();
        return this.mode;
      })
      .catch((error: unknown) => {
        if (this.worker === worker && token === this.sourceToken) {
          this.failToSimulated(
            `Pose tracking unavailable: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
        return this.mode;
      });
  }

  private createCaptureCanvas(): void {
    if (typeof OffscreenCanvas !== "undefined") {
      this.offscreen = new OffscreenCanvas(CAPTURE_WIDTH, CAPTURE_HEIGHT);
      this.offscreenContext = this.offscreen.getContext("2d");
      return;
    }
    this.capture = document.createElement("canvas");
    this.capture.width = CAPTURE_WIDTH;
    this.capture.height = CAPTURE_HEIGHT;
    this.context = this.capture.getContext("2d", { willReadFrequently: false });
  }

  private startSamplingLoop(): void {
    this.stopSamplingLoop();
    this.sampleTimer = window.setInterval(
      () => this.sampleOnce(),
      SAMPLE_INTERVAL_MS,
    );
    this.sampleOnce();
  }

  private stopSamplingLoop(): void {
    if (this.sampleTimer !== 0) {
      window.clearInterval(this.sampleTimer);
      this.sampleTimer = 0;
    }
  }

  private sampleOnce(): void {
    if (
      this.mode !== "ready" ||
      this.busy ||
      this.worker === undefined ||
      !this.videoReady() ||
      this.video === undefined
    ) {
      return;
    }

    const now = performance.now();
    const t = now - this.startedAt;

    const lastResult = this.resultTimes[this.resultTimes.length - 1];
    if (lastResult !== undefined && now - lastResult > 2000) {
      this.resultTimes.length = 0;
      this.rate = 0;
      this.emitStats();
    }

    const bitmap = this.captureBitmap();
    if (bitmap === undefined) return;

    const worker = this.worker;
    const token = this.sourceToken;
    this.busy = true;
    bitmap
      .then((image) => worker.detect(image, t))
      .then((frame) => {
        if (token !== this.sourceToken) return;
        this.acceptResult(frame);
      })
      .catch((error: unknown) => {
        if (token !== this.sourceToken) return;
        this.handleFailure(error);
      })
      .finally(() => {
        if (token === this.sourceToken) this.busy = false;
      });
  }

  private captureBitmap(): Promise<ImageBitmap> | undefined {
    const video = this.video;
    if (video === undefined) return undefined;
    if (this.offscreen !== undefined && this.offscreenContext !== null) {
      this.offscreenContext.drawImage(
        video,
        0,
        0,
        CAPTURE_WIDTH,
        CAPTURE_HEIGHT,
      );
      return Promise.resolve(this.offscreen.transferToImageBitmap());
    }
    if (this.capture === undefined || this.context === null) return undefined;
    this.context.drawImage(video, 0, 0, CAPTURE_WIDTH, CAPTURE_HEIGHT);
    return createImageBitmap(this.capture);
  }

  private acceptResult(frame: PoseFrame): void {
    const landmarks = frame.landmarks;
    const t = frame.t;
    const havePose = landmarks.length >= 33;

    this.latestLandmarks = landmarks;
    this.failures = 0;
    this.noteResult(frame.ms);

    const events = havePose ? this.detector.feed(landmarks, t) : [];
    // When no pose, cancel an in-progress charge.
    if (!havePose && this.detector.charging) {
      events.push({ type: "cancel" });
      this.detector.reset();
    }

    this.handlers.onFrame?.(havePose ? landmarks : undefined);
    if (havePose) {
      // Aim + shuffle streams.
      // PoseThrowDetector already computes `aim`; emit shuffle separately.
      this.handlers.onShuffle?.(shuffleFromPose(landmarks));
      for (const event of events) {
        if (event.type === "aim" || event.type === "chargeStart") {
          this.handlers.onAim?.(event.aim);
        } else if (event.type === "release") {
          this.handlers.onAim?.(event.aim);
        }
      }
    }
    if (events.length > 0) this.handlers.onPoseThrow?.(events);
    this.emitStats();
  }

  private handleFailure(error: unknown): void {
    this.failures += 1;
    if (this.failures >= MAX_FAILURES) {
      this.failToSimulated(
        `Pose tracking failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }
    this.setStatus(
      "ready",
      `Pose hiccup — retrying (${this.failures}/${MAX_FAILURES}).`,
    );
  }

  private noteResult(ms: number): void {
    const now = performance.now();
    this.resultTimes.push(now);
    while (this.resultTimes.length > 0 && now - this.resultTimes[0]! > 2000) {
      this.resultTimes.shift();
    }
    this.rate =
      this.resultTimes.length <= 1
        ? 0
        : (this.resultTimes.length - 1) /
          Math.max(1, (now - this.resultTimes[0]!) / 1000);
    this.latencies.push(ms);
    if (this.latencies.length > 8) this.latencies.shift();
    this.latency =
      this.latencies.reduce((sum, value) => sum + value, 0) /
      this.latencies.length;
  }

  private videoReady(): boolean {
    return (
      this.video !== undefined &&
      this.video.readyState >= 2 &&
      this.video.videoWidth > 0
    );
  }

  private stopSimulatedIdle(): void {
    if (this.simulateTimer !== 0) {
      window.clearInterval(this.simulateTimer);
      this.simulateTimer = 0;
    }
  }

  private failToSimulated(message: string): void {
    this.stopSource();
    this.stopSimulatedIdle();
    this.sourceKind = "simulated";
    this.setStatus("simulated", message);
  }

  private emitStats(): void {
    this.handlers.onStats?.(this.stats);
  }

  private handlePhoneState(state: RTCPeerConnectionState): void {
    if (this.sourceKind !== "phone") return;
    if (state === "disconnected") {
      this.setStatus("loading", "Phone camera disconnected — waiting to reconnect…");
      return;
    }
    if (state === "failed" || state === "closed") {
      this.failToSimulated("Phone camera connection lost.");
    }
  }

  private stopSource(): void {
    this.sourceToken += 1;
    this.stopSamplingLoop();
    this.worker?.dispose();
    this.worker = undefined;
    this.busy = false;
    if (this.detector.charging) {
      // Releasing a disconnected camera cancels in-progress charges.
      this.handlers.onPoseThrow?.([{ type: "cancel" }]);
    }
    this.detector.reset();
    this.resultTimes.length = 0;
    this.latencies.length = 0;
    this.latency = 0;
    this.rate = 0;
    this.stopCamera();
    this.sourceKind = "none";
  }

  private stopCamera(): void {
    const phone = this.phone;
    this.phone = undefined;
    this.phoneTransport = undefined;
    phone?.close();
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = undefined;
    if (this.video !== undefined) {
      this.video.pause();
      this.video.srcObject = null;
      this.video.remove();
      this.video = undefined;
    }
    this.capture = undefined;
    this.context = null;
    this.offscreen = undefined;
    this.offscreenContext = null;
  }
}
