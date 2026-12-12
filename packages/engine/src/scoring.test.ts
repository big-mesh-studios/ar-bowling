import { describe, expect, it } from "vitest";
import {
  FRAMES_PER_GAME,
  scoreBowling,
  scanRolls,
  totalScore,
  type FrameSummary,
} from "./scoring";

const lastScore = (rolls: number[]): number | null => {
  const frames = scoreBowling(rolls);
  for (let index = frames.length - 1; index >= 0; index--) {
    const score = frames[index]!.score;
    if (score !== null) return score;
  }
  return null;
};

const complete = (rolls: number[]): FrameSummary[] => scoreBowling(rolls);

describe("scoring basics", () => {
  it("scores an empty game with ten incomplete frames", () => {
    const frames = scanRolls([]).frames;
    expect(frames).toHaveLength(FRAMES_PER_GAME);
    expect(frames.every((frame) => !frame.complete)).toBe(true);
    expect(frames.every((frame) => frame.score === null)).toBe(true);
    expect(totalScore([])).toBe(0);
  });

  it("scores an open game", () => {
    // Frame 1: 1 + 4 = 5. Frame 2: 6 + 4... no, 6+4=10 spare. Keep open.
    const frames = complete([1, 4, 4, 5]);
    expect(frames[0]!.score).toBe(5);
    expect(frames[0]!.complete).toBe(true);
    expect(frames[0]!.rolls).toEqual([1, 4]);
    expect(frames[0]!.marks).toEqual(["1", "4"]);
    expect(frames[1]!.rolls).toEqual([4, 5]);
    expect(frames[1]!.score).toBe(14);
    expect(lastScore([1, 4, 4, 5])).toBe(14);
  });

  it("scores a perfect game at 300", () => {
    // Nine strikes, then a strike on roll 1 of the tenth with two bonuses.
    const rolls = Array.from({ length: 12 }, () => 10);
    const frames = complete(rolls);
    expect(frames).toHaveLength(10);
    expect(frames.every((frame) => frame.complete)).toBe(true);
    expect(frames[0]!.score).toBe(30);
    expect(frames[9]!.score).toBe(300);
    expect(frames[9]!.rolls).toEqual([10, 10, 10]);
    expect(frames[9]!.marks).toEqual(["X", "X", "X"]);
    expect(totalScore(rolls)).toBe(300);
  });

  it("scores an all-spares game", () => {
    // 5 + 5 in every frame; tenth needs a third roll which is also 5.
    const rolls = Array.from({ length: 21 }, () => 5);
    const frames = complete(rolls);
    expect(frames.every((frame) => frame.spare || frame.number === 10)).toBe(
      true,
    );
    expect(frames[0]!.score).toBe(15);
    expect(frames[0]!.marks).toEqual(["5", "/"]);
    expect(frames[9]!.rolls).toEqual([5, 5, 5]);
    expect(frames[9]!.score).toBe(150);
  });

  it("scores an all-spares game with nines", () => {
    // 9 + 1 spares; bonus roll is 9.
    const rolls: number[] = [];
    for (let frame = 0; frame < 9; frame++) rolls.push(9, 1);
    rolls.push(9, 1, 9);
    const frames = complete(rolls);
    expect(frames[9]!.score).toBe((frames[8]!.score ?? 0) + 19);
    expect(frames[9]!.score).toBe(190);
  });

  it("scores a gutter game at zero", () => {
    const rolls = Array.from({ length: 20 }, () => 0);
    expect(totalScore(rolls)).toBe(0);
    const frames = complete(rolls);
    expect(frames.every((frame) => frame.complete)).toBe(true);
    expect(frames[0]!.marks).toEqual(["-", "-"]);
  });

  it("marks strikes and spares", () => {
    const simple = complete(
      [10, 3, 7, 1, 1, ...Array(14).fill(0)].slice(0, 20),
    );
    expect(simple[0]!.marks).toEqual(["X"]);
    expect(simple[0]!.score).toBe(20); // 10 + 3 + 7
    expect(simple[1]!.marks).toEqual(["3", "/"]);
    expect(simple[1]!.score).toBe(31); // 20 + (10 + 1)
  });
});

describe("tenth-frame rules", () => {
  it("strike in the tenth earns two bonus rolls", () => {
    const firstNine = Array.from({ length: 9 }, () => [10]).flat();
    // Nine strikes; tenth: X then 3 then 4.
    const rolls = [...firstNine, 10, 3, 4];
    const frames = complete(rolls);
    const tenth = frames[9]!;
    expect(tenth.rolls).toEqual([10, 3, 4]);
    expect(tenth.strike).toBe(true);
    expect(tenth.complete).toBe(true);
    expect(tenth.frameScore).toBe(17);
    expect(tenth.score).toBe((frames[8]!.score ?? 0) + 17);
  });

  it("spare in the tenth earns one bonus roll", () => {
    const firstNine = Array.from({ length: 9 }, () => [10]).flat();
    const rolls = [...firstNine, 7, 3, 9];
    const frames = complete(rolls);
    const tenth = frames[9]!;
    expect(tenth.rolls).toEqual([7, 3, 9]);
    expect(tenth.spare).toBe(true);
    expect(tenth.complete).toBe(true);
    expect(tenth.frameScore).toBe(19);
  });

  it("open tenth ends after two rolls", () => {
    const rolls = [...Array.from({ length: 18 }, () => 0), 4, 5, 9];
    // The stray 9 beyond a complete tenth is ignored by scanRolls.
    const frames = scanRolls(rolls.slice(0, 20)).frames;
    expect(frames[9]!.rolls).toEqual([4, 5]);
    expect(frames[9]!.complete).toBe(true);
    expect(frames[9]!.score).toBe(9);
  });

  it("tenth frame X X n", () => {
    const firstNine = Array.from({ length: 9 }, () => [10]).flat();
    const frames = complete([...firstNine, 10, 10, 4]);
    expect(frames[9]!.rolls).toEqual([10, 10, 4]);
    expect(frames[9]!.marks).toEqual(["X", "X", "4"]);
    expect(frames[9]!.frameScore).toBe(24);
  });

  it("tenth frame X n /", () => {
    const firstNine = Array.from({ length: 9 }, () => [10]).flat();
    const frames = complete([...firstNine, 10, 4, 6]);
    expect(frames[9]!.rolls).toEqual([10, 4, 6]);
    expect(frames[9]!.marks).toEqual(["X", "4", "/"]);
    expect(frames[9]!.frameScore).toBe(20);
  });

  it("tenth frame X n m (no spare)", () => {
    const firstNine = Array.from({ length: 9 }, () => [10]).flat();
    const frames = complete([...firstNine, 10, 4, 3]);
    expect(frames[9]!.marks).toEqual(["X", "4", "3"]);
    expect(frames[9]!.frameScore).toBe(17);
  });

  it("tenth frame n / X", () => {
    const firstNine = Array.from({ length: 9 }, () => [10]).flat();
    const frames = complete([...firstNine, 3, 7, 10]);
    expect(frames[9]!.marks).toEqual(["3", "/", "X"]);
    expect(frames[9]!.frameScore).toBe(20);
  });

  it("partial tenth waits for bonuses", () => {
    const firstNine = Array.from({ length: 9 }, () => [10]).flat();
    const afterStrike = scanRolls([...firstNine, 10]).frames;
    expect(afterStrike[9]!.complete).toBe(false);
    expect(afterStrike[9]!.rolls).toEqual([10]);

    const afterSecond = scanRolls([...firstNine, 10, 4]).frames;
    expect(afterSecond[9]!.complete).toBe(false);
    expect(afterSecond[9]!.rolls).toEqual([10, 4]);
  });

  it("counts scan state correctly", () => {
    const scan = scanRolls([10, 4, 3]);
    expect(scan.currentFrame).toBe(3);
    expect(scan.rollsInCurrentFrame).toBe(0);
    expect(scan.completedFrames).toBe(2);

    const mid = scanRolls([10, 4]);
    expect(mid.currentFrame).toBe(2);
    expect(mid.rollsInCurrentFrame).toBe(1);
  });
});

describe("validation", () => {
  it("rejects invalid pinfalls", () => {
    expect(() => scoreBowling([11])).toThrow();
    expect(() => scoreBowling([-1])).toThrow();
    expect(() => scoreBowling([1.5])).toThrow();
    expect(() => scoreBowling([Number.NaN])).toThrow();
  });

  it("rejects two open rolls exceeding ten in frames 1-9", () => {
    expect(() => scoreBowling([6, 5])).toThrow();
    expect(() => scoreBowling([10, 6, 5])).toThrow(); // frame 2 shares no rack with frame 1
    expect(() => scoreBowling([10, 6, 4])).not.toThrow(); // frame 2 open 6+4
  });

  it("rejects invalid tenth-frame combinations", () => {
    const firstNine = Array.from({ length: 9 }, () => [10]).flat();
    // Open first two rolls can't exceed ten.
    expect(() => scoreBowling([...firstNine, 6, 5])).toThrow();
    // X then n then m where n + m > 10 on the shared second rack.
    expect(() => scoreBowling([...firstNine, 10, 4, 7])).toThrow();
  });

  it("accepts incomplete games", () => {
    expect(() => scoreBowling([1])).not.toThrow();
    expect(() => scoreBowling([10, 10])).not.toThrow(); // incomplete tenth? no — frames 1,2 strikes
    expect(scanRolls([10, 10]).completedFrames).toBe(2);
  });
});
