import { Show } from "solid-js";
import { hud } from "./state";

/**
 * Full-screen bake progress, shown after Start while the asset worker finishes
 * and the first WebGL frame is compiled. It deliberately stays up until that
 * frame has been drawn, so the player never sees a blank canvas followed by a
 * frozen tab.
 */
export function LoadingScreen() {
  const percent = () => Math.round(hud().loadingProgress * 100);

  return (
    <div class="loading-screen">
      <div class="loading-card">
        <span class="loading-badge">
          <span class="loading-spinner" />
          Neon Lanes
        </span>
        <h1 class="loading-title">Setting the lane</h1>
        <p class="loading-sub">
          The pins, ball, and lane boards are being built off the main thread.
        </p>

        <div
          class="loading-bar"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent()}
        >
          <div
            class="loading-fill"
            style={{ width: `${hud().loadingProgress * 100}%` }}
          />
        </div>
        <div class="loading-meta">
          <span>{hud().loadingPhase}</span>
          <span class="loading-percent">{percent()}%</span>
        </div>
        <div class="loading-meta">
          <span>{hud().loadingDetail}</span>
        </div>

        <Show when={hud().ready}>
          <p class="loading-hint">Ready on the approach.</p>
        </Show>
      </div>
    </div>
  );
}
