/** In-game overlay: top bar, scorecard, pin rack, controls, camera. */

import { createSignal, For, Show } from "solid-js";
import { hud } from "./state";
import { Scoreboard } from "./Scoreboard";
import { CurrentFrameCard } from "./CurrentFrameCard";
import { FullscreenButton } from "./FullscreenButton";
import { ConsoleButton } from "./ConsoleButton";
import { CameraDialog } from "./CameraDialog";
import { Toast } from "./Toast";

import type { PhoneTransport } from "../camera/phone-camera";

export interface HudProps {
  readonly onAim: (direction: number) => void;
  readonly onShuffle: (direction: number) => void;
  readonly onShuffleSet: (amount: number) => void;
  readonly onHook: (direction: number) => void;
  readonly onChargeStart: () => void;
  readonly onChargeRelease: () => void;
  readonly onChargeCancel: () => void;
  readonly onCycleCamera: () => void;
  readonly onCameraMode: (mode: "address" | "chase" | "pinDeck") => void;
  readonly onToggleAudio: () => void;
  readonly onConnectPhone: (url: string, transport: PhoneTransport) => void;
  readonly onLocalCamera: () => void;
  readonly onSimulated: () => void;
  readonly videoElement?: () => HTMLVideoElement | undefined;
}

// Pin triangle rows in traditional numbering order.
const PIN_ROWS: readonly (readonly number[])[] = [
  [1],
  [2, 3],
  [4, 5, 6],
  [7, 8, 9, 10],
];

function PinRack() {
  const standing = (pinNumber: number): boolean =>
    hud().pinRack[pinNumber - 1] ?? true;
  return (
    <div class="pin-rack" aria-label="Pin rack">
      <div class="pin-rack-title">
        Pins <span>{hud().pinsStanding}/10</span>
      </div>
      <For each={PIN_ROWS}>
        {(row) => (
          <div class="pin-row">
            <For each={row}>
              {(pinNumber) => (
                <span
                  class={["pin-dot", { knocked: !standing(pinNumber) }]}
                  title={`Pin ${pinNumber}`}
                >
                  {pinNumber}
                </span>
              )}
            </For>
          </div>
        )}
      </For>
    </div>
  );
}

function PowerGauge() {
  return (
    <Show when={hud().charging}>
      <div
        class={["power-gauge", { over: hud().overcharge > 0.02 }]}
        role="progressbar"
        aria-label="Throw power"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(hud().power * 100)}
      >
        <span class="power-title">
          {hud().overcharge > 0.02 ? "Overcharge" : "Power"}
        </span>
        <div class="power-track">
          <div
            class="power-fill"
            style={{
              width: `${Math.round(hud().power * 100)}%`,
              "background-color": `hsl(${Math.round(120 * (1 - hud().power))} 85% 55%)`,
            }}
          />
        </div>
        <span class="power-value">{Math.round(hud().power * 100)}%</span>
      </div>
    </Show>
  );
}

function HoldButton(props: {
  readonly onChargeStart: () => void;
  readonly onChargeRelease: () => void;
  readonly onChargeCancel: () => void;
}) {
  return (
    <button
      class={["action", "throw-button", { charging: hud().charging }]}
      disabled={hud().final || hud().mode !== "address"}
      onPointerDown={(event) => {
        if (event.button !== 0 && event.pointerType === "mouse") return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        props.onChargeStart();
      }}
      onPointerUp={(event) => {
        props.onChargeRelease();
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      }}
      onPointerCancel={() => props.onChargeCancel()}
      onLostPointerCapture={() => props.onChargeCancel()}
      onContextMenu={(event) => event.preventDefault()}
    >
      {hud().charging ? "Release!" : "Throw"}
      <span class="key">{hud().charging ? "Power" : "Space"}</span>
    </button>
  );
}

export function Hud(props: HudProps) {
  const [cameraOpen, setCameraOpen] = createSignal(false);
  const [showCurrentFrame, setShowCurrentFrame] = createSignal(true);

  return (
    <>
      <header class="topbar">
        <div class="player-card">
          <span class="kicker">Bowler</span>
          <span class="player-name-hud">{hud().playerName}</span>
          <span class="player-sub">
            {hud().playerIndex + 1}/{hud().playerCount}
            <Show when={hud().playerBumpers}>
              <span class="bumper-badge" title="Bumpers on">
                Bumpers
              </span>
            </Show>
          </span>
        </div>
        <div class="frame-card">
          <span class="kicker">Frame</span>
          <span class="big-number">
            {hud().frame}
            <small>/10</small>
          </span>
          <span class="roll-chip">Roll {Math.min(hud().rollInFrame, 3)}</span>
        </div>
        <div class="score-card">
          <span class="kicker">Score</span>
          <span class="big-number">{hud().score}</span>
        </div>
        <div class="mode-card">
          <span class={["status-chip", `mode-${hud().mode}`]}>
            {hud().mode === "rolling"
              ? "rolling…"
              : hud().mode === "settle"
                ? "settle"
                : hud().final
                  ? "final"
                  : "ready"}
          </span>
          <span class="kicker">
            {hud().mode === "address"
              ? "Your shot"
              : hud().final
                ? "Game over"
                : "Watch the pins"}
          </span>
        </div>

        <span class="fps-pill">{hud().fps} fps</span>

        <Show when={showCurrentFrame()}>
          <CurrentFrameCard />
        </Show>
        <button
          type="button"
          class="icon-button"
          onClick={() => setShowCurrentFrame((value) => !value)}
          aria-label={
            showCurrentFrame()
              ? "Hide current frame panel"
              : "Show current frame panel"
          }
          title={
            showCurrentFrame()
              ? "Hide current frame panel"
              : "Show current frame panel"
          }
        >
          {showCurrentFrame() ? "✕" : "▤"}
        </button>

        <button
          type="button"
          class="icon-button"
          aria-label={hud().audioMuted ? "Unmute sound" : "Mute sound"}
          title={hud().audioMuted ? "Sound off" : "Sound on"}
          onClick={props.onToggleAudio}
        >
          {hud().audioMuted ? "🔇" : "🔊"}
        </button>

        <ConsoleButton />
        <FullscreenButton />
      </header>

      <aside class="side-panel">
        <PinRack />

        <div class="aim-panel">
          <div class="aim-row">
            <span class="kicker">Shuffle</span>
            <button
              type="button"
              class="icon-button"
              onClick={() => props.onShuffle(-1)}
              title="Shuffle left (A)"
            >
              ◀
            </button>
            <span class="aim-value">
              {(
                (hud().lanePosition / Math.max(hud().shuffleLimit, 0.001)) *
                100
              ).toFixed(0)}
              %
            </span>
            <button
              type="button"
              class="icon-button"
              onClick={() => props.onShuffle(1)}
              title="Shuffle right (D)"
            >
              ▶
            </button>
          </div>
          <input
            class="shuffle-slider"
            type="range"
            min="-1"
            max="1"
            step="0.01"
            value={
              hud().shuffleLimit > 0
                ? hud().lanePosition / hud().shuffleLimit
                : 0
            }
            onInput={(event) =>
              props.onShuffleSet(Number(event.currentTarget.value))
            }
          />
          <div class="aim-row">
            <span class="kicker">Aim</span>
            <button
              type="button"
              class="icon-button"
              onClick={() => props.onAim(-1)}
              title="Aim left (←)"
            >
              ◀
            </button>
            <span class="aim-value">
              {hud().aimDegrees > 0 ? "+" : ""}
              {hud().aimDegrees}°
            </span>
            <button
              type="button"
              class="icon-button"
              onClick={() => props.onAim(1)}
              title="Aim right (→)"
            >
              ▶
            </button>
          </div>
          <div class="aim-row">
            <span class="kicker">Hook</span>
            <button
              type="button"
              class="icon-button"
              onClick={() => props.onHook(-1)}
              title="Less hook (Q)"
            >
              ◀
            </button>
            <span class="aim-value">{hud().hook.toFixed(2)}</span>
            <button
              type="button"
              class="icon-button"
              onClick={() => props.onHook(1)}
              title="More hook (E)"
            >
              ▶
            </button>
          </div>
        </div>

        <div class="camera-panel">
          <div class="kicker">Camera</div>
          <div class="camera-modes">
            <For each={["address", "chase", "pinDeck"] as const}>
              {(mode) => (
                <button
                  type="button"
                  class={["chip-button", { active: hud().cameraMode === mode }]}
                  onClick={() => props.onCameraMode(mode)}
                >
                  {mode === "pinDeck" ? "pin deck" : mode}
                </button>
              )}
            </For>
          </div>
        </div>
      </aside>

      <PowerGauge />

      <footer class="controls">
        <div class="hint-row">
          <span>
            <strong>A/D</strong> shuffle
          </span>
          <span>
            <strong>← →</strong> aim
          </span>
          <span>
            <strong>Q/E</strong> hook
          </span>
          <span>
            <strong>Space</strong> hold → release
          </span>
          <span>
            <strong>C</strong> camera
          </span>
          <span>
            <strong>M</strong> sound
          </span>
        </div>
        <div class="action-row">
          <button
            type="button"
            class="action"
            onClick={() => props.onShuffle(-1)}
          >
            ◀ Shuffle
          </button>
          <button type="button" class="action" onClick={() => props.onAim(-1)}>
            ◀ Aim
          </button>
          <HoldButton
            onChargeStart={props.onChargeStart}
            onChargeRelease={props.onChargeRelease}
            onChargeCancel={props.onChargeCancel}
          />
          <button type="button" class="action" onClick={() => props.onAim(1)}>
            Aim ▶
          </button>
          <button
            type="button"
            class="action"
            onClick={() => props.onShuffle(1)}
          >
            Shuffle ▶
          </button>
          <span class="divider" />
          <button type="button" class="action" onClick={props.onCycleCamera}>
            Camera
          </button>
          <button
            type="button"
            class="action"
            onClick={() => setCameraOpen(true)}
          >
            Webcam
          </button>
          <button type="button" class="action" onClick={props.onToggleAudio}>
            {hud().audioMuted ? "Sound off" : "Sound on"}
          </button>
        </div>
      </footer>

      <Toast />

      <Show when={cameraOpen()}>
        <CameraDialog
          onClose={() => setCameraOpen(false)}
          onConnectPhone={props.onConnectPhone}
          onLocalCamera={props.onLocalCamera}
          onSimulated={props.onSimulated}
          videoElement={props.videoElement}
        />
      </Show>

      <Show when={hud().final}>
        <div class="final-backdrop">
          <div class="final-card">
            <span class="kicker">Match complete</span>
            <h2>Neon Lanes</h2>
            <Scoreboard title="Final scorecard" />
            <p class="final-leader">
              <Show when={hud().scoreboard.length > 0}>
                <strong>
                  {(() => {
                    const snapshot = [...hud().scoreboard].sort(
                      (a, b) => b.score - a.score,
                    );
                    return snapshot[0]?.player.name ?? "";
                  })()}
                </strong>
                {" leads with "}
                {(() => {
                  const snapshot = [...hud().scoreboard].sort(
                    (a, b) => b.score - a.score,
                  );
                  return snapshot[0]?.score ?? 0;
                })()}
              </Show>
            </p>
            <button
              type="button"
              class="action primary"
              onClick={() => window.location.reload()}
            >
              Play again
            </button>
          </div>
        </div>
      </Show>

      <button
        type="button"
        class="camera-fab"
        onClick={() => setCameraOpen(true)}
        title="Webcam pose"
      >
        📷
      </button>
    </>
  );
}
