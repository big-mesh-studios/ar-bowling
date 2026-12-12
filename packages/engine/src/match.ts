/**
 * Multi-player match orchestration on top of pure per-player scoring.
 *
 * Any number of named players take turns. Players bowl frame by frame in
 * order: each player finishes their current frame (strike, spare or open)
 * before the next player starts theirs; frames repeat until every player has
 * completed ten. Scoring per player replays that player's own rolls.
 */

import { FRAMES_PER_GAME, scanRolls, type FrameSummary } from "./scoring";

export interface BowlingPlayer {
  readonly id: string;
  readonly name: string;
  /** Bumper rails inside the gutters; eliminates gutter balls for this player. */
  readonly bumpers: boolean;
}

export interface PlayerGame {
  readonly player: BowlingPlayer;
  readonly rolls: readonly number[];
}

export interface PlayerSnapshot extends PlayerGame {
  readonly frames: readonly FrameSummary[];
  readonly currentFrame: number;
  readonly rollsInCurrentFrame: number;
  readonly frameComplete: boolean;
  readonly complete: boolean;
  /** Cumulative score through the last scorable frame. */
  readonly score: number;
}

export type PinReset = "full" | "partial";

export interface RollResult {
  readonly playerId: string;
  readonly pinfall: number;
  /** Frame number (1–10) the roll belongs to. */
  readonly frame: number;
  /** Roll number within the frame (1–3), 1-based. */
  readonly rollInFrame: number;
  readonly frameCompleted: boolean;
  readonly strike: boolean;
  readonly spare: boolean;
  /** Whether knocked pins are re-racked and standing pins restored... */
  readonly fullReset: boolean;
  readonly gameComplete: boolean;
  readonly matchComplete: boolean;
}

export function sanitizeName(name: string, fallback: string): string {
  const trimmed = name.trim().slice(0, 40);
  return trimmed.length === 0 ? fallback : trimmed;
}

export function createPlayers(
  names: readonly { name: string; bumpers?: boolean }[],
): BowlingPlayer[] {
  const list = names.length === 0 ? [{ name: "Player 1" }] : names;
  return list.map((entry, index) => ({
    id: `p${index + 1}`,
    name: sanitizeName(entry.name, `Player ${index + 1}`),
    bumpers: entry.bumpers ?? false,
  }));
}

interface MatchPlayer {
  readonly player: BowlingPlayer;
  rolls: number[];
}

export class BowlingMatch {
  private readonly players: MatchPlayer[];
  private activeIndex = 0;

  constructor(players: readonly BowlingPlayer[]) {
    if (players.length === 0) {
      throw new Error("BowlingMatch needs at least one player.");
    }
    const seen = new Set<string>();
    this.players = players.map((player, index) => {
      let id = player.id || `p${index + 1}`;
      while (seen.has(id)) id = `${id}x`;
      seen.add(id);
      return { player: { ...player, id }, rolls: [] };
    });
  }

  get playerCount(): number {
    return this.players.length;
  }

  get currentPlayer(): BowlingPlayer {
    return this.players[this.activeIndex]!.player;
  }

  get currentPlayerIndex(): number {
    return this.activeIndex;
  }

  /** The frame the current player is on, 1…10. */
  get currentFrame(): number {
    return scanRolls(this.currentRolls()).currentFrame;
  }

  /** Rolls already bowled inside the current player's current frame. */
  get rollsInCurrentFrame(): number {
    return scanRolls(this.currentRolls()).rollsInCurrentFrame;
  }

  get matchComplete(): boolean {
    return this.players.every((entry) => scanRolls(entry.rolls).gameComplete);
  }

  get gameComplete(): boolean {
    return scanRolls(this.currentRolls()).gameComplete;
  }

  currentRolls(playerId?: string): readonly number[] {
    const entry =
      playerId === undefined
        ? this.players[this.activeIndex]!
        : (this.players.find((p) => p.player.id === playerId) ?? {
            rolls: [],
          });
    return entry.rolls;
  }

  snapshot(): PlayerSnapshot[] {
    return this.players.map((entry) => {
      const scan = scanRolls(entry.rolls);
      let score = 0;
      for (const frame of scan.frames) {
        if (frame.score === null) break;
        score = frame.score;
      }
      return {
        player: entry.player,
        rolls: entry.rolls,
        frames: scan.frames,
        currentFrame: scan.currentFrame,
        rollsInCurrentFrame: scan.rollsInCurrentFrame,
        frameComplete: scan.frameComplete,
        complete: scan.gameComplete,
        score,
      };
    });
  }

  /**
   * Records one roll for the current player. `pinfall` is pins knocked down
   * by this roll alone. Returns the physics re-rack instruction: `full`
   * restores a complete fresh triangle, `partial` removes knocked pins and
   * leaves standing pins where they are. (Between any two rolls knocked
   * pins are swept; `partial` vs `full` says which pins return.)
   */
  recordRoll(pinfall: number): RollResult {
    if (this.matchComplete) throw new Error("The match is complete.");
    if (!Number.isInteger(pinfall) || pinfall < 0 || pinfall > 10) {
      throw new Error(`Invalid pinfall ${pinfall}.`);
    }

    const entry = this.players[this.activeIndex]!;
    const scanBefore = scanRolls(entry.rolls);
    const frame = scanBefore.currentFrame;
    const rollInFrame = scanBefore.rollsInCurrentFrame + 1;
    const completedBefore = scanBefore.completedFrames;
    const rollsInFrameBefore = scanBefore.rollsInCurrentFrame;
    const frameRollsBefore = scanBefore.frames[frame - 1]?.rolls ?? [];

    const rollsAfter = [...entry.rolls, pinfall];
    const scanAfter = scanRolls(rollsAfter);
    const frameCompleted = scanAfter.completedFrames > completedBefore;

    // Validate per-frame consistency (e.g. two open rolls exceeding ten).
    // scanRolls itself is lenient; check explicitly.
    validateAppendedRoll(frameRollsBefore, pinfall, frame, rollsInFrameBefore);

    // Record the appended roll.
    this.players[this.activeIndex]!.rolls = rollsAfter;

    const frameSummary = scanAfter.frames[frame - 1];
    const strike = frameCompleted && frameSummary?.strike === true;
    const spare = frameCompleted && frameSummary?.spare === true;

    // Pin re-rack decision for the *next* roll, if any.
    let fullReset: boolean;
    if (frameCompleted) {
      fullReset = true;
    } else if (frame === FRAMES_PER_GAME) {
      // Tenth frame, waiting on bonus rolls. Was a re-rack earned?
      const rollsInFrame = scanAfter.rollsInCurrentFrame;
      const frameRolls = scanAfter.frames[frame - 1]?.rolls ?? [];
      if (rollsInFrame === 1) {
        fullReset = pinfall === 10;
      } else if (rollsInFrame === 2) {
        const first = frameRolls[0] ?? 0;
        const second = frameRolls[1] ?? 0;
        fullReset = first === 10 ? second === 10 : first + second === 10;
      } else {
        fullReset = true;
      }
    } else if (rollsInFrameBefore === 0) {
      // First roll of a frame, not complete ⇒ second roll on same rack.
      fullReset = false;
    } else {
      fullReset = true;
    }

    const matchComplete = this.matchComplete;
    let nextPlayer = this.activeIndex;
    if (matchComplete) {
      // stay
    } else if (frameCompleted) {
      // Find next player who isn't finished.
      for (let step = 1; step <= this.players.length; step++) {
        const candidate = (this.activeIndex + step) % this.players.length;
        if (!scanRolls(this.players[candidate]!.rolls).gameComplete) {
          nextPlayer = candidate;
          break;
        }
      }
    }
    if (!matchComplete) this.activeIndex = nextPlayer;

    return {
      playerId: entry.player.id,
      pinfall,
      frame,
      rollInFrame,
      frameCompleted,
      strike,
      spare,
      fullReset,
      gameComplete: scanAfter.gameComplete,
      matchComplete,
    };
  }
}

function validateAppendedRoll(
  frameRollsBefore: readonly number[],
  pinfall: number,
  frameNumber: number,
  rollsInFrameBefore: number,
): void {
  const lastFrame = frameNumber === FRAMES_PER_GAME;
  if (rollsInFrameBefore === 0) return;

  if (!lastFrame && rollsInFrameBefore === 1) {
    const first = frameRollsBefore[0] ?? 0;
    if (first !== 10 && first + pinfall > 10) {
      throw new Error(
        `frame ${frameNumber}: two rolls total ${first + pinfall} > 10`,
      );
    }
    return;
  }

  if (lastFrame) {
    const first = frameRollsBefore[0] ?? 0;
    if (rollsInFrameBefore === 1) {
      const firstStrike = first === 10;
      if (!firstStrike && first + pinfall > 10) {
        throw new Error(
          `frame ${frameNumber}: two rolls total ${first + pinfall} > 10`,
        );
      }
    } else if (rollsInFrameBefore === 2) {
      const firstStrike = first === 10;
      const second = frameRollsBefore[1] ?? 0;
      if (firstStrike) {
        if (second !== 10 && second + pinfall > 10) {
          throw new Error(
            `frame ${frameNumber}: rolls 2+3 total ${second + pinfall} > 10`,
          );
        }
      }
      // Other tenth-frame re-rack cases can't overfill.
    }
  }
}
