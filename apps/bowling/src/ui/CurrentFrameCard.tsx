/** Compact top-right HUD card: only the active player's current frame. */

import { hud } from "./state";

export function CurrentFrameCard() {
  const snapshot = hud().scoreboard;
  const activeIndex = hud().playerIndex;
  const player = snapshot[activeIndex];
  const frameNumber = player?.currentFrame ?? 1;
  const frame = player?.frames[frameNumber - 1] ?? player?.frames[0];

  return (
    <div class="frame-card current-frame-card" aria-label="Current frame">
      <span class="kicker">Frame</span>
      <span class="big-number">
        {frameNumber}
        <small>/10</small>
      </span>
      <span class="current-frame-marks">
        {frame ? frame.marks.join(" ") : ""}
      </span>
    </div>
  );
}
