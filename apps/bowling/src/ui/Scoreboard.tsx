/** Classic ten-frame bowling scorecard, per player, live updating. */

import { For, Show } from "solid-js";
import { FRAMES_PER_GAME, type FrameSummary } from "@ar-bowling/engine";
import type { PlayerSnapshot } from "@ar-bowling/engine";
import { hud } from "./state";

const padMarks = (frame: FrameSummary, slots: number): string[] => {
  const marks = [...frame.marks];
  while (marks.length < slots) marks.push("");
  return marks.slice(0, slots);
};

export function Scoreboard(props: { readonly title?: string }) {
  const snapshot = (): readonly PlayerSnapshot[] => hud().scoreboard;
  const activeIndex = (): number => hud().playerIndex;

  return (
    <section class="scoreboard" aria-label={props.title ?? "Scoreboard"}>
      <Show when={props.title}>{(title) => <h2>{title()}</h2>}</Show>
      <div class="score-sheet">
        <For each={snapshot()}>
          {(player, playerIndex) => (
            <div
              class={[
                "score-player",
                { active: playerIndex() === activeIndex() && !hud().final },
                { finished: player.complete },
              ]}
            >
              <div class="score-player-head">
                <span class="score-name" title={player.player.name}>
                  {player.player.name}
                  <Show when={player.player.bumpers}>
                    <span class="bumper-badge" title="Bumpers on">
                      B
                    </span>
                  </Show>
                </span>
                <span class="score-total">{player.score}</span>
              </div>
              <div class="score-frames">
                <For each={player.frames}>
                  {(frame) => (
                    <div
                      class={[
                        "frame-cell",
                        { frame10: frame.number === FRAMES_PER_GAME },
                        {
                          current:
                            playerIndex() === activeIndex() &&
                            frame.number === player.currentFrame &&
                            !player.complete &&
                            !hud().final,
                        },
                        { strike: frame.strike },
                        { spare: frame.spare },
                        { complete: frame.complete },
                      ]}
                    >
                      <span class="frame-number">{frame.number}</span>
                      <div class="frame-rolls">
                        <For
                          each={padMarks(
                            frame,
                            frame.number === FRAMES_PER_GAME ? 3 : 2,
                          )}
                        >
                          {(mark) => <span class="roll-mark">{mark}</span>}
                        </For>
                      </div>
                      <span class="frame-score">{frame.score ?? ""}</span>
                    </div>
                  )}
                </For>
              </div>
            </div>
          )}
        </For>
      </div>
    </section>
  );
}
