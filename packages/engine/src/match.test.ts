import { describe, expect, it } from "vitest";
import { BowlingMatch, createPlayers, sanitizeName } from "./match";
import { PIN_COUNT, PIN_SPACING, PIN_SPOTS, ROW_GAP } from "./pin-layout";

const twoPlayers = () =>
  new BowlingMatch(
    createPlayers([
      { name: "Ada", bumpers: true },
      { name: "Grace", bumpers: false },
    ]),
  );

/** Bowl a full perfect game for the current player ordering helper. */
function bowlStrikes(match: BowlingMatch, count: number): void {
  for (let i = 0; i < count; i++) match.recordRoll(10);
}

describe("pin layout", () => {
  it("places ten pins in a standard triangle", () => {
    expect(PIN_SPOTS).toHaveLength(PIN_COUNT);
    expect(PIN_SPOTS[0]).toMatchObject({ pinNumber: 1, x: 0 });
    // Headpin at 60ft down the lane (negative Z), foul line at z=0.
    expect(PIN_SPOTS[0]!.z).toBeCloseTo(-18.29, 5);
    // Row 1: two pins ±half spacing, one row gap further down the lane.
    expect(PIN_SPOTS[1]!.x).toBeCloseTo(-PIN_SPACING / 2, 9);
    expect(PIN_SPOTS[2]!.x).toBeCloseTo(PIN_SPACING / 2, 9);
    expect(PIN_SPOTS[1]!.z).toBeCloseTo(-(18.29 + ROW_GAP), 9);
    // Row 3: four pins, 1.5 spacing wide.
    expect(PIN_SPOTS[6]!.x).toBeCloseTo(-1.5 * PIN_SPACING, 9);
    expect(PIN_SPOTS[9]!.x).toBeCloseTo(1.5 * PIN_SPACING, 9);
    expect(PIN_SPOTS[9]!.z).toBeCloseTo(-(18.29 + 3 * ROW_GAP), 9);
    // Adjacent pins are one spacing apart.
    const dx = PIN_SPOTS[1]!.x - PIN_SPOTS[0]!.x;
    const dz = PIN_SPOTS[1]!.z - PIN_SPOTS[0]!.z;
    expect(Math.hypot(dx, dz)).toBeCloseTo(PIN_SPACING, 9);
  });
});

describe("player setup", () => {
  it("sanitizes names with fallbacks", () => {
    expect(sanitizeName("  ", "Player 1")).toBe("Player 1");
    expect(sanitizeName(" Ada ", "Player 1")).toBe("Ada");
    expect(sanitizeName("x".repeat(80), "Player 1")).toHaveLength(40);
  });

  it("creates any number of named players with per-player bumpers", () => {
    const players = createPlayers([
      { name: "Ada", bumpers: true },
      { name: "", bumpers: false },
      { name: "Kid", bumpers: true },
      { name: "Sam" },
      { name: "Pat", bumpers: false },
    ]);
    expect(players).toHaveLength(5);
    expect(players[0]!.name).toBe("Ada");
    expect(players[1]!.name).toBe("Player 2");
    expect(players[0]!.bumpers).toBe(true);
    expect(players[1]!.bumpers).toBe(false);
    expect(players[2]!.bumpers).toBe(true);
    expect(players[3]!.bumpers).toBe(false);
    expect(new Set(players.map((p) => p.id)).size).toBe(5);
  });

  it("rejects an empty player list at match level", () => {
    expect(() => new BowlingMatch([])).toThrow();
  });
});

describe("match orchestration", () => {
  it("alternates players frame by frame", () => {
    const match = twoPlayers();
    expect(match.currentPlayer.name).toBe("Ada");
    expect(match.currentFrame).toBe(1);

    match.recordRoll(10); // Ada strike frame 1
    expect(match.currentPlayer.name).toBe("Grace");
    expect(match.currentFrame).toBe(1);

    match.recordRoll(4); // Grace roll 1
    expect(match.currentPlayer.name).toBe("Grace"); // same frame continues
    expect(match.rollsInCurrentFrame).toBe(1);
  });

  it("spare path alternates correctly", () => {
    const match = twoPlayers();
    match.recordRoll(10); // Ada X
    match.recordRoll(4); // Grace first
    expect(match.currentPlayer.name).toBe("Grace");
    match.recordRoll(6); // Grace spare
    expect(match.currentPlayer.name).toBe("Ada");
    expect(match.currentFrame).toBe(2);
  });

  it("a player's strike still lets the next player finish their frame", () => {
    const match = twoPlayers();
    match.recordRoll(10); // Ada X frame1
    match.recordRoll(10); // Grace X frame1
    expect(match.currentPlayer.name).toBe("Ada");
    expect(match.currentFrame).toBe(2);
  });

  it("tracks re-rack events", () => {
    const match = twoPlayers();
    let result = match.recordRoll(4); // Ada open first roll
    expect(result.fullReset).toBe(false);
    expect(result.frameCompleted).toBe(false);
    expect(result.rollInFrame).toBe(1);

    // Grace's first roll... match alternates only after frame complete; Ada
    // still owns the second roll.
    result = match.recordRoll(3); // Ada second roll (open frame: 4 + 3 = 7)
    expect(result.fullReset).toBe(true);
    expect(result.frameCompleted).toBe(true);
    expect(result.rollInFrame).toBe(2);
  });

  it("strike re-racks full on next roll", () => {
    const match = twoPlayers();
    const result = match.recordRoll(10);
    expect(result.strike).toBe(true);
    expect(result.frameCompleted).toBe(true);
    expect(result.fullReset).toBe(true);
  });

  it("rejects invalid pinfalls and over-full frames", () => {
    const match = twoPlayers();
    expect(() => match.recordRoll(11)).toThrow();
    expect(() => match.recordRoll(-1)).toThrow();
    expect(() => match.recordRoll(1.5)).toThrow();
    match.recordRoll(7);
    expect(() => match.recordRoll(4)).toThrow(); // 7 + 4 > 10
  });

  it("tenth-frame bonus reset logic", () => {
    const match = new BowlingMatch(createPlayers([{ name: "Solo" }]));
    // Bowl nine frames as open 0,1 to reach frame ten quickly.
    for (let frame = 0; frame < 9; frame++) {
      match.recordRoll(0);
      match.recordRoll(1);
    }
    expect(match.currentFrame).toBe(10);

    let result = match.recordRoll(10); // X in tenth
    expect(result.frameCompleted).toBe(false);
    expect(result.fullReset).toBe(true);

    result = match.recordRoll(10); // X bonus 1
    expect(result.frameCompleted).toBe(false);
    expect(result.fullReset).toBe(true);

    result = match.recordRoll(10); // X bonus 2
    expect(result.frameCompleted).toBe(true);
    expect(result.matchComplete).toBe(true);
  });

  it("tenth-frame spare reset logic", () => {
    const match = new BowlingMatch(createPlayers([{ name: "Solo" }]));
    for (let frame = 0; frame < 9; frame++) {
      match.recordRoll(0);
      match.recordRoll(1);
    }
    match.recordRoll(3); // tenth roll1
    let result = match.recordRoll(7); // spare
    expect(result.frameCompleted).toBe(false);
    expect(result.fullReset).toBe(true);
    result = match.recordRoll(9); // bonus
    expect(result.frameCompleted).toBe(true);
    expect(result.fullReset).toBe(true);
  });

  it("tenth-frame partial reset when strike then short roll", () => {
    const match = new BowlingMatch(createPlayers([{ name: "Solo" }]));
    for (let frame = 0; frame < 9; frame++) {
      match.recordRoll(0);
      match.recordRoll(1);
    }
    match.recordRoll(10); // X
    const result = match.recordRoll(4); // short roll2 on fresh rack
    expect(result.fullReset).toBe(false); // keep remaining pins
    expect(result.frameCompleted).toBe(false);
    const last = match.recordRoll(4); // roll3 needs remaining 6; give 4
    expect(last.fullReset).toBe(true);
    expect(last.frameCompleted).toBe(true);
  });

  it("full games per player complete the match in turn order", () => {
    const match = twoPlayers();
    // Ada perfect, Grace perfect, interleaved per frame.
    for (let frame = 0; frame < 9; frame++) {
      match.recordRoll(10); // Ada
      match.recordRoll(10); // Grace
    }
    // Frame 10 for Ada
    match.recordRoll(10);
    match.recordRoll(10);
    match.recordRoll(10);
    // Frame 10 for Grace
    match.recordRoll(10);
    match.recordRoll(10);
    match.recordRoll(10);
    expect(match.matchComplete).toBe(true);

    const snapshot = match.snapshot();
    expect(snapshot[0]!.score).toBe(300);
    expect(snapshot[1]!.score).toBe(300);
    expect(snapshot[0]!.player.name).toBe("Ada");
    expect(snapshot[0]!.player.bumpers).toBe(true);
    expect(snapshot[1]!.player.bumpers).toBe(false);
  });

  it("skips players who already finished", () => {
    const match = new BowlingMatch(
      createPlayers([{ name: "Fast" }, { name: "Slow" }]),
    );
    // Fast bowls perfect; Slow bowls gutter. Interleave until Fast done.
    for (let frame = 0; frame < 9; frame++) {
      match.recordRoll(10); // Fast
      match.recordRoll(0); // Slow
      match.recordRoll(0); // Slow
    }
    match.recordRoll(10); // Fast tenth
    match.recordRoll(10);
    match.recordRoll(10);
    // Only Slow remains; turn order returns to Slow.
    expect(match.currentPlayer.name).toBe("Slow");
    expect(match.matchComplete).toBe(false);
  });

  it("scores independent per-player games", () => {
    const match = twoPlayers();
    match.recordRoll(10); // Ada X
    match.recordRoll(0); // Grace
    match.recordRoll(0); // Grace
    // Ada frame2...
    const snapshot = match.snapshot();
    expect(snapshot[0]!.rolls).toEqual([10]);
    expect(snapshot[1]!.rolls).toEqual([0, 0]);
  });

  it("void unused helper", () => {
    const match = new BowlingMatch(createPlayers([{ name: "x" }]));
    bowlStrikes(match, 12);
    expect(match.matchComplete).toBe(true);
  });
});
