/**
 * Pre-game player setup: any number of named players, optional per-player
 * bumpers. No hard cap; empty names fall back to "Player N". Names are
 * sanitized; duplicates are allowed (IDs are assigned by order).
 *
 * Drafts live in a Solid store so each row's name/bumpers update in place.
 * A plain signal of fresh objects would hand `<For>` a new item identity on
 * every keystroke, remounting the row and stealing focus from the input.
 */

import { createStore, For } from "solid-js";
import { sanitizeName, type BowlingPlayer } from "@ar-bowling/engine";

export interface SetupDraft {
  name: string;
  bumpers: boolean;
}

export interface SetupScreenProps {
  readonly onStart: (players: BowlingPlayer[]) => void;
}

const QUICK_ADD = ["Kid", "Pro", "Guest", "Grandma", "Coach"];

export function SetupScreen(props: SetupScreenProps) {
  const [drafts, setDrafts] = createStore<SetupDraft[]>([
    { name: "Player 1", bumpers: false },
  ]);

  const updateName = (index: number, name: string): void => {
    setDrafts((list) => {
      const draft = list[index];
      if (draft !== undefined) draft.name = name;
    });
  };

  const updateBumpers = (index: number, bumpers: boolean): void => {
    setDrafts((list) => {
      const draft = list[index];
      if (draft !== undefined) draft.bumpers = bumpers;
    });
  };

  const addPlayer = (name?: string): void => {
    setDrafts((list) => {
      list.push({
        name: name ?? `Player ${list.length + 1}`,
        bumpers: false,
      });
    });
  };

  const removePlayer = (index: number): void => {
    setDrafts((list) =>
      list.length <= 1 ? list : list.filter((_, i) => i !== index),
    );
  };

  const movePlayer = (index: number, direction: -1 | 1): void => {
    setDrafts((list) => {
      const target = index + direction;
      if (target < 0 || target >= list.length) return;
      const [entry] = list.splice(index, 1);
      if (entry !== undefined) list.splice(target, 0, entry);
    });
  };

  const start = (event: Event): void => {
    event.preventDefault();
    const players: BowlingPlayer[] = drafts.map((draft, index) => ({
      id: `p${index + 1}`,
      name: sanitizeName(draft.name, `Player ${index + 1}`),
      bumpers: draft.bumpers,
    }));
    props.onStart(players);
  };

  return (
    <div class="setup-screen">
      <form class="setup-card" onSubmit={start}>
        <header class="setup-header">
          <p class="kicker">Neon Lanes</p>
          <h1>Who's bowling tonight?</h1>
          <p class="setup-sub">
            Add any number of players. Pick names, and give kids (or anyone who
            wants them) bumpers in the gutters — no gutter balls.
          </p>
        </header>

        <div class="player-list">
          <For each={drafts}>
            {(draft, index) => (
              <div class="player-row-setup">
                <span class="player-ordinal">{index() + 1}</span>
                <label class="player-name-field">
                  <span class="sr-only">Player name</span>
                  <input
                    type="text"
                    value={draft.name}
                    maxlength="40"
                    placeholder={`Player ${index() + 1}`}
                    onInput={(event) =>
                      updateName(index(), event.currentTarget.value)
                    }
                  />
                </label>
                <label
                  class="bumper-toggle"
                  title="Bumper rails inside the gutters — eliminates gutter balls"
                >
                  <input
                    type="checkbox"
                    checked={draft.bumpers}
                    onChange={(event) =>
                      updateBumpers(index(), event.currentTarget.checked)
                    }
                  />
                  <span class="bumper-box" />
                  <span class="bumper-label">Bumpers</span>
                </label>
                <span class="row-actions">
                  <button
                    type="button"
                    class="icon-button"
                    title="Move up"
                    disabled={index() === 0}
                    onClick={() => movePlayer(index(), -1)}
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    class="icon-button"
                    title="Move down"
                    disabled={index() === drafts.length - 1}
                    onClick={() => movePlayer(index(), 1)}
                  >
                    ▼
                  </button>
                  <button
                    type="button"
                    class="icon-button danger"
                    title="Remove player"
                    disabled={drafts.length <= 1}
                    onClick={() => removePlayer(index())}
                  >
                    ✕
                  </button>
                </span>
              </div>
            )}
          </For>
        </div>

        <div class="setup-add-row">
          <button
            type="button"
            class="ghost-button"
            onClick={() => addPlayer()}
          >
            + Add player
          </button>
          <For each={QUICK_ADD}>
            {(label) => (
              <button
                type="button"
                class="ghost-button chip"
                onClick={() => addPlayer(label)}
              >
                + {label}
              </button>
            )}
          </For>
        </div>

        <footer class="setup-footer">
          <p class="controls-hint">
            <strong>A/D</strong> shuffle · <strong>← →</strong> aim ·{" "}
            <strong>Q/E</strong> hook · hold <strong>Space</strong> / click /
            tap to charge, release to throw · webcam optional
          </p>
          <button type="submit" class="start-button">
            Start bowling
            <span class="start-count">
              {drafts.length} player{drafts.length === 1 ? "" : "s"}
            </span>
          </button>
        </footer>
      </form>
    </div>
  );
}
