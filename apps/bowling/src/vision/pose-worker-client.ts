/**
 * A thin client around the MediaPipe pose worker.
 *
 * Exactly one inference runs at a time. The tracker offers it a fresh bitmap
 * every ~80 ms; when the previous frame is still in flight the offer is
 * declined and that frame is simply dropped. MediaPipe tracking is much faster
 * than the old batched pipeline, and dropping stale frames is better than
 * decoding a backlog.
 */

import type { PoseLandmark } from "@ar-bowling/vision";
import {
  type PoseDelegate,
  type PoseWorkerRequest,
  type PoseWorkerResponse,
} from "./pose-protocol";

export interface PoseFrame {
  /** Capture time in milliseconds since the tracker started. */
  readonly t: number;
  readonly ms: number;
  readonly landmarks: readonly PoseLandmark[];
  readonly delegate: PoseDelegate;
}

export interface PoseWorkerHandlers {
  onProgress?(phase: string, loaded: number, total: number): void;
  onError?(message: string): void;
}

const BOOT_TIMEOUT_MS = 60_000;
const RUN_TIMEOUT_MS = 10_000;

interface Pending {
  readonly id: number;
  readonly resolve: (frame: PoseFrame) => void;
  readonly reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout> | undefined;
}

export interface PoseWorkerReady {
  readonly loadMs: number;
  readonly delegate: PoseDelegate;
}

export class PoseWorker {
  private worker: Worker | undefined;
  private pending: Pending | undefined;
  private nextId = 1;
  private starting: Promise<PoseWorkerReady> | undefined;
  private bootResolve: ((ready: PoseWorkerReady) => void) | undefined;
  private bootReject: ((error: Error) => void) | undefined;
  private bootTimer: ReturnType<typeof setTimeout> | undefined;
  private failed = false;

  delegate: PoseDelegate | undefined;

  constructor(private readonly handlers: PoseWorkerHandlers = {}) {}

  get busy(): boolean {
    return this.pending !== undefined;
  }

  start(modelUrl: string): Promise<PoseWorkerReady> {
    if (this.starting === undefined) this.starting = this.boot(modelUrl);
    return this.starting;
  }

  private boot(modelUrl: string): Promise<PoseWorkerReady> {
    return new Promise<PoseWorkerReady>((resolve, reject) => {
      this.bootResolve = resolve;
      this.bootReject = reject;
      this.bootTimer = setTimeout(() => {
        this.fail(new Error("Pose worker timed out while loading."));
      }, BOOT_TIMEOUT_MS);

      const worker = new Worker(new URL("./pose-worker.ts", import.meta.url), {
        type: "module",
      });
      this.worker = worker;

      worker.onmessage = (event: MessageEvent<PoseWorkerResponse>) => {
        this.handle(event.data);
      };
      worker.onerror = (event) => {
        this.fail(new Error(event.message || "Pose worker crashed."));
      };

      worker.postMessage({
        type: "load",
        modelUrl,
      } satisfies PoseWorkerRequest);
    });
  }

  private handle(response: PoseWorkerResponse): void {
    switch (response.type) {
      case "progress":
        this.handlers.onProgress?.(
          response.phase,
          response.loaded,
          response.total,
        );
        return;
      case "ready": {
        this.delegate = response.delegate;
        this.clearBootTimer();
        const resolve = this.bootResolve;
        this.bootResolve = undefined;
        this.bootReject = undefined;
        resolve?.({
          loadMs: response.loadMs,
          delegate: response.delegate,
        });
        return;
      }
      case "unavailable": {
        this.fail(new Error(response.reason));
        return;
      }
      case "result": {
        const pending = this.takePending(response.id);
        pending?.resolve({
          t: response.t,
          ms: response.ms,
          landmarks: response.landmarks,
          delegate: response.delegate,
        });
        return;
      }
      case "error": {
        const pending = this.takePending(response.id);
        pending?.reject(new Error(response.message));
        this.handlers.onError?.(response.message);
        return;
      }
    }
  }

  private takePending(id: number): Pending | undefined {
    const pending = this.pending;
    if (pending === undefined || pending.id !== id) return undefined;
    if (pending.timer !== undefined) clearTimeout(pending.timer);
    this.pending = undefined;
    return pending;
  }

  detect(bitmap: ImageBitmap, t: number): Promise<PoseFrame> {
    const worker = this.worker;
    if (worker === undefined || this.failed) {
      bitmap.close();
      return Promise.reject(new Error("Pose worker is not running."));
    }
    if (this.pending !== undefined) {
      bitmap.close();
      return Promise.reject(new Error("Pose worker is busy."));
    }

    const id = this.nextId++;
    return new Promise<PoseFrame>((resolve, reject) => {
      const pending: Pending = {
        id,
        resolve,
        reject,
        timer: undefined,
      };
      pending.timer = setTimeout(() => {
        if (this.pending?.id !== id) return;
        this.pending = undefined;
        reject(new Error("Pose inference timed out."));
      }, RUN_TIMEOUT_MS);
      this.pending = pending;

      try {
        worker.postMessage(
          { type: "detect", id, t, bitmap } satisfies PoseWorkerRequest,
          [bitmap],
        );
      } catch (error) {
        this.takePending(id);
        bitmap.close();
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private fail(error: Error): void {
    this.failed = true;
    this.clearBootTimer();
    const bootReject = this.bootReject;
    this.bootReject = undefined;
    this.bootResolve = undefined;
    bootReject?.(error);

    const pending = this.pending;
    this.pending = undefined;
    if (pending !== undefined) {
      if (pending.timer !== undefined) clearTimeout(pending.timer);
      pending.reject(error);
    }

    this.worker?.terminate();
    this.worker = undefined;
    this.handlers.onError?.(error.message);
  }

  private clearBootTimer(): void {
    if (this.bootTimer !== undefined) clearTimeout(this.bootTimer);
    this.bootTimer = undefined;
  }

  dispose(): void {
    this.failed = true;
    this.clearBootTimer();
    const error = new Error("Pose worker disposed.");
    this.bootReject?.(error);
    this.bootResolve = undefined;
    this.bootReject = undefined;

    const pending = this.pending;
    this.pending = undefined;
    if (pending !== undefined) {
      if (pending.timer !== undefined) clearTimeout(pending.timer);
      pending.reject(error);
    }

    this.worker?.terminate();
    this.worker = undefined;
  }
}
