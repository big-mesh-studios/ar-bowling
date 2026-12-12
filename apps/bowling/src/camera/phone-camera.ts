/**
 * The PC side of the Android phone camera.
 *
 * Two transports are supported behind one interface:
 *
 * - WebRTC: lowest latency, native MediaStream, preferred.
 * - JPEG over WebSocket: TCP-based fallback for PCs/networks where the WebRTC
 *   ICE handshake cannot complete. It decodes JPEG frames into a hidden canvas
 *   and exposes a canvas capture stream, so the tracker sees the same kind of
 *   MediaStream either way.
 *
 * `connectPhoneCamera` tries WebRTC first and automatically falls back to JPEG.
 */

import { phoneOfferUrl, phoneWebSocketUrl } from "./phone-address";

const ICE_GATHERING_TIMEOUT_MS = 3000;
const SIGNALLING_TIMEOUT_MS = 15_000;
const VIDEO_TIMEOUT_MS = 12_000;
const WEBRTC_FALLBACK_TIMEOUT_MS = 6500;
const JPEG_FRAME_TIMEOUT_MS = 12_000;
const JPEG_FPS = 15;

export type PhoneTransport = "webrtc" | "jpeg";

export interface PhoneCameraConnection {
  readonly transport: PhoneTransport;
  readonly stream: MediaStream;
  onStateChange?: (state: RTCPeerConnectionState) => void;
  close(): void;
}

export interface ConnectPhoneOptions {
  /** How long to wait for the phone's HTTP answer, in milliseconds. */
  readonly timeoutMs?: number;
  /** Initial connection-state observer; can be replaced after connecting. */
  readonly onStateChange?: (state: RTCPeerConnectionState) => void;
  /** Defaults to `auto`, which tries WebRTC and then JPEG. */
  readonly transport?: "auto" | PhoneTransport;
}

export class PhoneCameraError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "PhoneCameraError";
  }
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const raceWithTimeout = <T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new PhoneCameraError(message));
    }, timeoutMs);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });

const waitForIce = (
  peer: RTCPeerConnection,
  timeoutMs: number,
): Promise<void> =>
  new Promise((resolve) => {
    if (peer.iceGatheringState === "complete") {
      resolve();
      return;
    }

    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      peer.removeEventListener("icegatheringstatechange", check);
      resolve();
    };
    const check = (): void => {
      if (peer.iceGatheringState === "complete") finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    peer.addEventListener("icegatheringstatechange", check);
  });

const waitForVideo = (
  stream: Promise<MediaStream>,
  timeoutMs: number,
): Promise<MediaStream> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        new PhoneCameraError(
          "The phone connected but did not send a video track. Make sure the app's camera is running.",
        ),
      );
    }, timeoutMs);

    stream.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });

class WebRtcPhoneConnection implements PhoneCameraConnection {
  readonly transport = "webrtc" as const;
  private closed = false;
  onStateChange?: (state: RTCPeerConnectionState) => void;

  constructor(
    readonly peer: RTCPeerConnection,
    readonly stream: MediaStream,
  ) {}

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.onStateChange = undefined;
    for (const track of this.stream.getTracks()) track.stop();
    this.peer.close();
  }
}

const connectWebRtc = async (
  baseUrl: string,
  options: ConnectPhoneOptions,
): Promise<PhoneCameraConnection> => {
  if (typeof RTCPeerConnection === "undefined") {
    throw new PhoneCameraError("WebRTC is not available in this browser.");
  }

  const peer = new RTCPeerConnection({ iceServers: [] });
  const closePeer = (): void => {
    try {
      peer.close();
    } catch {
      // Ignore close races while reporting the original failure.
    }
  };

  let connection: WebRtcPhoneConnection | undefined;
  let streamSettled = false;
  let resolveStream!: (stream: MediaStream) => void;
  let rejectStream!: (error: Error) => void;
  const streamPromise = new Promise<MediaStream>((resolve, reject) => {
    resolveStream = resolve;
    rejectStream = reject;
  });

  const failStream = (message: string): void => {
    if (streamSettled) return;
    streamSettled = true;
    rejectStream(new PhoneCameraError(message));
  };

  peer.onconnectionstatechange = () => {
    const state = peer.connectionState;
    connection?.onStateChange?.(state);
    if (!streamSettled && (state === "failed" || state === "closed")) {
      failStream("The phone camera connection failed before video arrived.");
    }
  };

  peer.ontrack = (event) => {
    if (event.track.kind !== "video" || streamSettled) return;
    streamSettled = true;
    const stream = event.streams[0] ?? new MediaStream([event.track]);
    resolveStream(stream);
  };

  try {
    peer.addTransceiver("video", { direction: "recvonly" });
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    await waitForIce(peer, ICE_GATHERING_TIMEOUT_MS);

    const localDescription = peer.localDescription;
    if (localDescription === null) {
      throw new PhoneCameraError("The PC could not create a WebRTC offer.");
    }

    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      options.timeoutMs ?? SIGNALLING_TIMEOUT_MS,
    );

    let response: Response;
    try {
      response = await fetch(phoneOfferUrl(baseUrl), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: localDescription.type,
          sdp: localDescription.sdp,
        }),
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) {
        throw new PhoneCameraError(
          "The phone did not answer the WebRTC offer in time.",
        );
      }
      throw new PhoneCameraError(
        "Could not reach the phone. Check the IP/port and that both devices are on the same Wi-Fi.",
        { cause: error },
      );
    } finally {
      clearTimeout(timeout);
    }

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      let detail = body;
      try {
        const parsed = JSON.parse(body) as { error?: unknown };
        if (typeof parsed.error === "string") detail = parsed.error;
      } catch {
        // Keep the raw body.
      }
      throw new PhoneCameraError(
        `The phone rejected the WebRTC offer (HTTP ${response.status})${
          detail !== "" ? `: ${detail}` : ""
        }.`,
      );
    }

    const answer = (await response.json().catch(() => undefined)) as
      { type?: unknown; sdp?: unknown } | undefined;
    if (
      answer === undefined ||
      answer.type !== "answer" ||
      typeof answer.sdp !== "string"
    ) {
      throw new PhoneCameraError(
        "The phone returned an invalid WebRTC answer.",
      );
    }

    await peer.setRemoteDescription({ type: "answer", sdp: answer.sdp });
    const stream = await waitForVideo(streamPromise, VIDEO_TIMEOUT_MS);

    if (
      peer.connectionState === "failed" ||
      peer.connectionState === "closed"
    ) {
      throw new PhoneCameraError(
        "The phone camera connection dropped before video arrived.",
      );
    }

    connection = new WebRtcPhoneConnection(peer, stream);
    connection.onStateChange = options.onStateChange;
    return connection;
  } catch (error) {
    closePeer();
    throw error instanceof PhoneCameraError
      ? error
      : new PhoneCameraError(errorText(error), { cause: error });
  }
};

class JpegPhoneConnection implements PhoneCameraConnection {
  readonly transport = "jpeg" as const;
  private closed = false;
  onStateChange?: (state: RTCPeerConnectionState) => void;

  constructor(
    private readonly socket: WebSocket,
    readonly stream: MediaStream,
    private readonly canvas: HTMLCanvasElement,
  ) {}

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.onStateChange = undefined;
    try {
      this.socket.close();
    } catch {
      // Already closed.
    }
    for (const track of this.stream.getTracks()) track.stop();
    this.canvas.remove();
  }
}

const connectJpeg = async (
  baseUrl: string,
  options: ConnectPhoneOptions,
): Promise<PhoneCameraConnection> => {
  if (typeof WebSocket === "undefined") {
    throw new PhoneCameraError("WebSocket is not available in this browser.");
  }

  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 480;
  canvas.style.position = "fixed";
  canvas.style.left = "-10px";
  canvas.style.top = "-10px";
  canvas.style.width = "2px";
  canvas.style.height = "2px";
  canvas.style.opacity = "0";
  canvas.style.pointerEvents = "none";
  document.body.appendChild(canvas);

  const context = canvas.getContext("2d");
  if (context === null) {
    canvas.remove();
    throw new PhoneCameraError("Could not create the JPEG fallback canvas.");
  }

  const wsUrl = phoneWebSocketUrl(baseUrl);
  const socket = new WebSocket(wsUrl);
  socket.binaryType = "arraybuffer";

  let closed = false;
  let connection: JpegPhoneConnection | undefined;
  let pending: ArrayBuffer | undefined;
  let decoding = false;
  let firstSettled = false;

  let resolveFirst!: (connection: PhoneCameraConnection) => void;
  let rejectFirst!: (error: Error) => void;
  const firstFrame = new Promise<PhoneCameraConnection>((resolve, reject) => {
    resolveFirst = resolve;
    rejectFirst = reject;
  });

  const timer = setTimeout(() => {
    if (firstSettled) return;
    firstSettled = true;
    rejectFirst(
      new PhoneCameraError(
        "The phone's JPEG fallback connected but did not send a frame.",
      ),
    );
  }, options.timeoutMs ?? JPEG_FRAME_TIMEOUT_MS);

  const finish = (): void => {
    if (firstSettled) return;
    firstSettled = true;
    clearTimeout(timer);
    const stream = canvas.captureStream(JPEG_FPS);
    connection = new JpegPhoneConnection(socket, stream, canvas);
    connection.onStateChange = options.onStateChange;
    resolveFirst(connection);
  };

  const pump = (): void => {
    if (closed || decoding || pending === undefined) return;
    const buffer = pending;
    pending = undefined;
    decoding = true;
    createImageBitmap(new Blob([buffer], { type: "image/jpeg" })).then(
      (bitmap) => {
        if (!closed) {
          if (
            canvas.width !== bitmap.width ||
            canvas.height !== bitmap.height
          ) {
            canvas.width = bitmap.width;
            canvas.height = bitmap.height;
          }
          context.drawImage(bitmap, 0, 0);
          bitmap.close();
          finish();
        }
        decoding = false;
        pump();
      },
      () => {
        decoding = false;
        pump();
      },
    );
  };

  socket.onopen = () => {
    connection?.onStateChange?.("connected");
  };
  socket.onerror = () => {
    if (!firstSettled) {
      firstSettled = true;
      clearTimeout(timer);
      rejectFirst(
        new PhoneCameraError(
          `Could not open the JPEG fallback at ${wsUrl}. Is the phone app serving it?`,
        ),
      );
      return;
    }
    connection?.onStateChange?.("failed");
  };
  socket.onclose = () => {
    if (!firstSettled) {
      firstSettled = true;
      clearTimeout(timer);
      rejectFirst(
        new PhoneCameraError(
          `The phone closed the JPEG fallback at ${wsUrl} before sending a frame.`,
        ),
      );
      return;
    }
    connection?.onStateChange?.("closed");
  };
  socket.onmessage = (event) => {
    if (closed || typeof event.data === "string") return;
    if (event.data instanceof ArrayBuffer) {
      pending = event.data;
      pump();
      return;
    }
    if (event.data instanceof Blob) {
      void event.data.arrayBuffer().then((buffer) => {
        if (closed) return;
        pending = buffer;
        pump();
      });
    }
  };

  try {
    return await firstFrame;
  } catch (error) {
    closed = true;
    clearTimeout(timer);
    try {
      socket.close();
    } catch {
      // Already closed.
    }
    canvas.remove();
    throw error;
  }
};

/**
 * Connects to an Android phone showing a URL like `http://192.168.1.42:8765`.
 *
 * By default it tries WebRTC with a short deadline, then falls back to the
 * phone's JPEG-over-WebSocket stream. Pass `transport: "webrtc"` or `"jpeg"` to
 * force one path.
 */
export const connectPhoneCamera = async (
  baseUrl: string,
  options: ConnectPhoneOptions = {},
): Promise<PhoneCameraConnection> => {
  const transport = options.transport ?? "auto";

  if (transport === "jpeg") {
    return connectJpeg(baseUrl, options);
  }

  const webrtc = connectWebRtc(baseUrl, options);
  if (transport === "webrtc") {
    return webrtc;
  }

  try {
    return await raceWithTimeout(
      webrtc,
      WEBRTC_FALLBACK_TIMEOUT_MS,
      "WebRTC handshake timed out.",
    );
  } catch (webrtcError) {
    // A late WebRTC success must not leak a second camera stream.
    webrtc.then((connection) => connection.close()).catch(() => undefined);

    try {
      return await connectJpeg(baseUrl, options);
    } catch (jpegError) {
      throw new PhoneCameraError(
        `WebRTC failed: ${errorText(webrtcError)} JPEG fallback failed: ${errorText(jpegError)}`,
        { cause: jpegError },
      );
    }
  }
};
