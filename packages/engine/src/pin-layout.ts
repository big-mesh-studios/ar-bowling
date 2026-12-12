/**
 * Standard ten-pin triangle layout.
 *
 * Pins are spaced `PIN_SPACING` apart; the headpin sits `HEADPIN_DISTANCE`
 * down the lane from the foul line. Four rows run parallel to the foul line;
 * each row is one `ROW_GAP` further down the lane. The triangle's sides are
 * `PIN_SPACING`, which puts `ROW_GAP = PIN_SPACING * sqrt(3) / 2`.
 *
 * Coordinate convention: the foul line is at Z = 0, the bowler stands at
 * positive Z, and the pins/ball roll toward negative Z. +X is to the
 * bowler's right when looking down the lane.
 */

export const PIN_COUNT = 10;
export const PIN_SPACING = 0.3048; // 12 inches between adjacent pins
export const ROW_GAP = (PIN_SPACING * Math.sqrt(3)) / 2;
export const HEADPIN_DISTANCE = 18.29; // 60 feet from foul line to headpin
export const PIN_HEIGHT = 0.381;
export const PIN_BASE_RADIUS = 0.03;
export const BALL_RADIUS = 0.109;

export interface PinSpot {
  /** 1-based pin number in bowling's traditional naming. */
  readonly pinNumber: number;
  readonly x: number;
  readonly z: number;
}

/**
 * Bowling numbers pins diamond-style, each row reading left-to-right as seen
 * from the bowler:
 *
 *       1
 *      2 3
 *     4 5 6
 *    7 8 9 10
 */
export function pinLayout(headpinDistance = HEADPIN_DISTANCE): PinSpot[] {
  const spots: PinSpot[] = [];
  let pinNumber = 1;
  for (let row = 0; row < 4; row++) {
    const count = row + 1;
    const z = -(headpinDistance + row * ROW_GAP);
    const xStart = -((count - 1) * PIN_SPACING) / 2;
    for (let index = 0; index < count; index++) {
      spots.push({
        pinNumber,
        x: xStart + index * PIN_SPACING,
        z,
      });
      pinNumber += 1;
    }
  }
  return spots;
}

export const PIN_SPOTS: readonly PinSpot[] = pinLayout();
