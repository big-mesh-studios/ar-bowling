/**
 * Classic ten-pin bowling scoring.
 *
 * A game is up to ten frames per player. Frames 1–9 close after a strike or
 * two rolls; a strike scores ten plus the next two rolls, a spare ten plus
 * the next roll, an open frame its own pinfall. The tenth frame bowls up to
 * three rolls when marks are earned: a strike earns two bonus rolls, a spare
 * earns one, an open frame ends after two. Bonus rolls are real rolls bowled
 * in the tenth frame.
 *
 * `scanRolls` replays a flat list of per-roll pinfalls and reports every
 * frame, complete or not; incomplete trailing frames report `score: null`.
 * `scoreBowling` is the strict checked variant. Nothing here mutates input.
 */

export const FRAMES_PER_GAME = 10;
export const PINS_PER_FRAME = 10;

export interface FrameSummary {
  /** 1-based frame number. */
  readonly number: number;
  /** Pinfall per roll in this frame, in bowling order. */
  readonly rolls: readonly number[];
  /** Display marks per roll: `X`, `/`, `-`, or a pin count. */
  readonly marks: readonly string[];
  /** Whether the frame needs no further rolls. */
  readonly complete: boolean;
  readonly strike: boolean;
  readonly spare: boolean;
  /** Cumulative score through this frame, or null when not yet scorable. */
  readonly score: number | null;
  /** Points earned inside this frame (excluding earlier frames), or null. */
  readonly frameScore: number | null;
}

export interface RollScan {
  readonly frames: readonly FrameSummary[];
  /** Number of frames that are complete. */
  readonly completedFrames: number;
  /** 1-based number of the frame currently open. */
  readonly currentFrame: number;
  /** Rolls already bowled inside the current frame. */
  readonly rollsInCurrentFrame: number;
  /** Whether the current frame needs no further rolls. */
  readonly frameComplete: boolean;
  /** Whether all ten frames are complete. */
  readonly gameComplete: boolean;
  /** Total rolls consumed so far. */
  readonly rollsConsumed: number;
  /** Pins knocked across the whole game. */
  readonly totalPinfall: number;
}

const isRoll = (value: number): boolean =>
  Number.isInteger(value) && value >= 0 && value <= PINS_PER_FRAME;

const markFor = (value: number): string => (value === 0 ? "-" : String(value));

function marksForFrame(
  frameNumber: number,
  rolls: readonly number[],
): string[] {
  const lastFrame = frameNumber === FRAMES_PER_GAME;
  const marks: string[] = [];

  for (let index = 0; index < rolls.length; index++) {
    const value = rolls[index]!;

    if (value === PINS_PER_FRAME) {
      marks.push("X");
      continue;
    }

    if (!lastFrame) {
      if (index === 1 && rolls[0]! + value === PINS_PER_FRAME) {
        marks.push("/");
        continue;
      }
      marks.push(markFor(value));
      continue;
    }

    // Tenth frame.
    if (index === 1) {
      const firstWasStrike = rolls[0] === PINS_PER_FRAME;
      if (!firstWasStrike && rolls[0]! + value === PINS_PER_FRAME) {
        marks.push("/");
        continue;
      }
    } else if (index === 2) {
      const firstWasStrike = rolls[0] === PINS_PER_FRAME;
      const secondWasStrike = rolls[1] === PINS_PER_FRAME;
      if (firstWasStrike) {
        if (!secondWasStrike && rolls[1]! + value === PINS_PER_FRAME) {
          marks.push("/");
          continue;
        }
      }
      // When roll 3 starts a fresh rack there is no `/` without a `X` on
      // roll 2; a strike was already handled above.
    }
    marks.push(markFor(value));
  }

  return marks;
}

/** Replays a flat roll list into per-frame summaries. */
export function scanRolls(rolls: readonly number[]): RollScan {
  const flat = rolls.filter((value) => isRoll(value));
  const frames: FrameSummary[] = [];
  let rollIndex = 0;
  let totalPinfall = 0;
  let cumulative = 0;

  for (let frameNumber = 1; frameNumber <= FRAMES_PER_GAME; frameNumber++) {
    const lastFrame = frameNumber === FRAMES_PER_GAME;
    const frameRolls: number[] = [];
    let complete = false;
    let strike = false;
    let spare = false;
    let frameScore: number | null = null;
    let score: number | null = null;

    if (rollIndex >= flat.length) {
      frames.push(emptyFrame(frameNumber));
      continue;
    }

    if (!lastFrame) {
      const first = flat[rollIndex]!;
      frameRolls.push(first);
      rollIndex += 1;
      totalPinfall += first;
      if (first === PINS_PER_FRAME) {
        strike = true;
        complete = true;
        if (flat.length >= rollIndex + 2) {
          frameScore = PINS_PER_FRAME + flat[rollIndex]! + flat[rollIndex + 1]!;
        }
      } else if (rollIndex < flat.length) {
        const second = flat[rollIndex]!;
        frameRolls.push(second);
        rollIndex += 1;
        totalPinfall += second;
        complete = true;
        if (first + second === PINS_PER_FRAME) {
          spare = true;
          if (flat.length >= rollIndex + 1) {
            frameScore = PINS_PER_FRAME + flat[rollIndex]!;
          }
        } else {
          frameScore = first + second;
        }
      }
    } else {
      const first = flat[rollIndex]!;
      frameRolls.push(first);
      rollIndex += 1;
      totalPinfall += first;
      const firstStrike = first === PINS_PER_FRAME;

      if (rollIndex < flat.length) {
        const second = flat[rollIndex]!;
        frameRolls.push(second);
        rollIndex += 1;
        totalPinfall += second;
        const spareNow = !firstStrike && first + second === PINS_PER_FRAME;
        const needThird = firstStrike || spareNow;

        if (firstStrike) strike = true;
        if (spareNow) spare = true;

        if (needThird) {
          if (rollIndex < flat.length) {
            const third = flat[rollIndex]!;
            frameRolls.push(third);
            rollIndex += 1;
            totalPinfall += third;
            complete = true;
          }
        } else {
          complete = true;
        }

        if (complete) {
          frameScore = frameRolls.reduce((sum, value) => sum + value, 0);
        }
      }
    }

    if (complete && frameScore !== null) {
      cumulative += frameScore;
      score = cumulative;
    }

    frames.push({
      number: frameNumber,
      rolls: frameRolls,
      marks: marksForFrame(frameNumber, frameRolls),
      complete,
      strike,
      spare,
      score,
      frameScore,
    });
  }

  const completedFrames = frames.filter((frame) => frame.complete).length;
  const gameComplete = completedFrames === FRAMES_PER_GAME;

  let currentFrame = FRAMES_PER_GAME;
  let rollsInCurrentFrame = 0;
  let frameComplete = gameComplete;

  if (!gameComplete) {
    const open = frames.find(
      (frame) => !frame.complete && frame.rolls.length > 0,
    );
    const next = open ?? frames.find((frame) => !frame.complete);
    currentFrame = next?.number ?? FRAMES_PER_GAME;
    rollsInCurrentFrame = next?.rolls.length ?? 0;
    frameComplete = false;
  } else {
    rollsInCurrentFrame = frames[FRAMES_PER_GAME - 1]?.rolls.length ?? 0;
    frameComplete = true;
  }

  return {
    frames,
    completedFrames,
    currentFrame,
    rollsInCurrentFrame,
    frameComplete,
    gameComplete,
    rollsConsumed: rollIndex,
    totalPinfall,
  };
}

function emptyFrame(frameNumber: number): FrameSummary {
  return {
    number: frameNumber,
    rolls: [],
    marks: [],
    complete: false,
    strike: false,
    spare: false,
    score: null,
    frameScore: null,
  };
}

/** Strict scoring. Throws on any malformed roll sequence. */
export function scoreBowling(rolls: readonly number[]): FrameSummary[] {
  validateRolls(rolls);
  return [...scanRolls(rolls).frames];
}

/** Total score of a (possibly partial) valid game. */
export function totalScore(rolls: readonly number[]): number {
  const frames = scoreBowling(rolls);
  let total = 0;
  for (const frame of frames) {
    if (frame.score === null) break;
    total = frame.score;
  }
  return total;
}

function validateRolls(rolls: readonly number[]): void {
  let rollIndex = 0;
  for (let frameNumber = 1; frameNumber <= FRAMES_PER_GAME; frameNumber++) {
    const lastFrame = frameNumber === FRAMES_PER_GAME;
    if (rollIndex >= rolls.length) return;
    checkRoll(rolls[rollIndex], `frame ${frameNumber} roll 1`);
    const first = rolls[rollIndex]!;
    rollIndex += 1;

    if (!lastFrame) {
      if (first === PINS_PER_FRAME) continue;
      if (rollIndex >= rolls.length) return;
      checkRoll(rolls[rollIndex], `frame ${frameNumber} roll 2`);
      const second = rolls[rollIndex]!;
      if (first + second > PINS_PER_FRAME) {
        throw new Error(
          `frame ${frameNumber}: two rolls total ${first + second} > 10`,
        );
      }
      rollIndex += 1;
    } else {
      const firstStrike = first === PINS_PER_FRAME;
      if (rollIndex >= rolls.length) return;
      checkRoll(rolls[rollIndex], `frame ${frameNumber} roll 2`);
      const second = rolls[rollIndex]!;
      rollIndex += 1;
      if (!firstStrike && first + second > PINS_PER_FRAME) {
        throw new Error(
          `frame ${frameNumber}: two rolls total ${first + second} > 10`,
        );
      }
      const needThird = firstStrike || first + second === PINS_PER_FRAME;
      if (!needThird) return;
      if (rollIndex >= rolls.length) return;
      checkRoll(rolls[rollIndex], `frame ${frameNumber} roll 3`);
      const third = rolls[rollIndex]!;
      rollIndex += 1;
      if (firstStrike && second !== PINS_PER_FRAME) {
        if (second + third > PINS_PER_FRAME) {
          throw new Error(
            `frame ${frameNumber}: rolls 2+3 total ${second + third} > 10`,
          );
        }
      }
      return;
    }
  }
}

function checkRoll(value: number | undefined, where: string): void {
  if (value === undefined || !isRoll(value)) {
    throw new Error(`${where}: invalid pinfall ${String(value)}`);
  }
}
