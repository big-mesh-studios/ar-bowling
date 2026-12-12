/** Webcam / phone camera pose controls dialog. */

import { createSignal, For, onSettled, Show } from "solid-js";
import { normalizePhoneUrl } from "../camera/phone-address";
import type { PhoneTransport } from "../camera/phone-camera";
import { hud } from "./state";

export interface CameraDialogProps {
  readonly onClose: () => void;
  readonly onConnectPhone: (url: string, transport: PhoneTransport) => void;
  readonly onLocalCamera: () => void;
  readonly onSimulated: () => void;
  readonly videoElement?: () => HTMLVideoElement | undefined;
}

const STORAGE_KEY = "ar-bowling.phoneUrl";

const readStoredUrl = (): string => {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
};

const storeUrl = (url: string): void => {
  try {
    localStorage.setItem(STORAGE_KEY, url);
  } catch {
    // Private mode or locked-down storage policy.
  }
};

const GESTURES = [
  "Raise either hand above your shoulder to start charging.",
  "Lower it, or flick it downward, to release.",
  "Harder flicks + longer charges = more power.",
  "Sideways wrist flick adds hook; lean / shift sideways shuffles your stance.",
  "Moving your wrist left or right relative to your shoulder aims.",
];

export function CameraDialog(props: CameraDialogProps) {
  const [previewReady, setPreviewReady] = createSignal(false);
  const [url, setUrl] = createSignal(readStoredUrl());
  const [error, setError] = createSignal<string | undefined>();
  let previewBox: HTMLDivElement | undefined;

  const connectPhone = (transport: PhoneTransport): void => {
    const normalized = normalizePhoneUrl(url());
    if (normalized === undefined) {
      setError(
        "Enter the phone URL shown by the app, e.g. http://192.168.1.42:8765.",
      );
      return;
    }
    storeUrl(normalized);

    // A phone camera server is plain HTTP on the LAN. Browsers block HTTPS pages
    // from reaching HTTP URLs (mixed content), so drop the page back to HTTP.
    if (window.location.protocol === "https:" && normalized.startsWith("http://")) {
      try {
        sessionStorage.setItem(
          "ar-bowling.pendingPhoneConnect",
          JSON.stringify({ url: normalized, transport }),
        );
      } catch {
        // Ignore storage failures; the URL is still saved for manual retry.
      }
      setError("Reloading this page over HTTP (required to reach a LAN phone camera)…");
      const httpUrl = new URL(window.location.href);
      httpUrl.protocol = "http:";
      window.location.href = httpUrl.toString();
      return;
    }

    setError(undefined);
    props.onConnectPhone(normalized, transport);
  };

  onSettled(() => {
    // Move the tracker's hidden video into a visible preview while open.
    const video = props.videoElement?.();
    if (video !== undefined && previewBox !== undefined) {
      video.style.position = "relative";
      video.style.left = "";
      video.style.top = "";
      video.style.width = "100%";
      video.style.height = "100%";
      video.style.opacity = "1";
      video.style.pointerEvents = "none";
      video.style.transform = "scaleX(-1)";
      previewBox.replaceChildren(video);
      setPreviewReady(true);
      return () => {
        // Restore hidden placement.
        video.style.position = "fixed";
        video.style.left = "-10px";
        video.style.top = "-10px";
        video.style.width = "2px";
        video.style.height = "2px";
        video.style.opacity = "0";
        video.style.transform = "";
        document.body.appendChild(video);
        setPreviewReady(false);
      };
    }
    return undefined;
  });

  return (
    <div class="dialog-backdrop" onClick={props.onClose}>
      <div class="dialog-card" onClick={(event) => event.stopPropagation()}>
        <div class="dialog-head">
          <h2>Camera pose controls</h2>
          <button
            type="button"
            class="icon-button"
            onClick={props.onClose}
            title="Close"
          >
            ✕
          </button>
        </div>

        <p class="dialog-status">
          <span class={["status-chip", `status-${hud().visionStatus}`]}>
            {hud().visionStatus}
          </span>
          <span>{hud().visionSource}</span>
          <span>{hud().visionRate.toFixed(1)}/s</span>
          <span>{hud().visionLatency} ms</span>
        </p>
        <p class="dialog-message">{hud().visionMessage}</p>

        <div class="camera-preview" ref={(element) => (previewBox = element)}>
          <Show when={!previewReady()}>
            <span class="camera-placeholder">
              {hud().visionStatus === "ready"
                ? "Camera live"
                : "Connect a webcam or phone camera to bowl with body motion"}
            </span>
          </Show>
        </div>

        <form
          class="dialog-form"
          onSubmit={(event) => {
            event.preventDefault();
            connectPhone("webrtc");
          }}
        >
          <label class="field-label" for="phone-camera-url">
            Phone camera URL
          </label>
          <input
            id="phone-camera-url"
            class="text-input"
            value={url()}
            onInput={(event) => {
              setUrl(event.currentTarget.value);
              setError(undefined);
            }}
            placeholder="http://192.168.1.42:8765"
            autocomplete="off"
            spellcheck={false}
          />
          <p class="dialog-note">
            On your phone, open <strong>AR Golf Phone Cam</strong> and tap{" "}
            <strong>Start WebRTC</strong> or <strong>Start JPEG fallback</strong>.
            Both devices must be on the same Wi-Fi.
          </p>
          <Show when={error() !== undefined}>
            <p class="dialog-error">{error()}</p>
          </Show>
          <div class="dialog-actions">
            <button type="submit" class="action primary">
              Connect WebRTC
            </button>
            <button
              type="button"
              class="action"
              onClick={() => connectPhone("jpeg")}
            >
              JPEG fallback
            </button>
          </div>
        </form>

        <ul class="gesture-list">
          <For each={GESTURES}>{(line) => <li>{line}</li>}</For>
        </ul>

        <div class="dialog-actions">
          <button
            type="button"
            class="action"
            onClick={props.onLocalCamera}
          >
            Use this PC's webcam
          </button>
          <button type="button" class="action" onClick={props.onSimulated}>
            Keyboard &amp; mouse
          </button>
        </div>
        <p class="dialog-note">
          Pose detection runs locally in your browser (Google MediaPipe); no
          video leaves your device. Keyboard, mouse and touchscreen keep working
          regardless.
        </p>
      </div>
    </div>
  );
}
