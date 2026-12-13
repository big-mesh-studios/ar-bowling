/**
 * The debug console's command table. Each command is a small closure over the
 * object it drives; the renderer and world do not know a console exists.
 */

import type { ResolutionControl } from "../render/resolution-controller";
import type { FullscreenControl, ScreenOrientation } from "./fullscreen";

export type { ResolutionControl };

export interface CommandHelp {
  readonly name: string;
  readonly args?: string;
  readonly description: string;
}

export interface CommandEntry {
  readonly description: string;
  readonly args?: string;
  readonly run: (rest: readonly string[]) => string | Promise<string>;
}

export type CommandOutput = string | readonly CommandHelp[];

export class Commander {
  private readonly commands: Record<string, CommandEntry>;

  constructor(commands: Record<string, CommandEntry>) {
    this.commands = commands;
  }

  run(line: string): CommandOutput | Promise<CommandOutput> {
    const [name, ...rest] = line.trim().toLowerCase().split(/\s+/);
    if (name === "/help" || name === "") {
      return this.help();
    }
    const command = this.commands[name];
    if (command === undefined) {
      return `unknown command "${line}" — try /help`;
    }
    return command.run(rest);
  }

  /** Every command, alphabetical, for completion and `/help`. */
  help(): readonly CommandHelp[] {
    return [
      { name: "/help", description: "list every command" },
      ...Object.entries(this.commands)
        .map(([name, command]) => ({
          name,
          args: command.args,
          description: command.description,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    ];
  }

  /** The names that start with `typed`, for tab completion. */
  complete(typed: string): string[] {
    return this.help()
      .map((command) => command.name)
      .filter((name) => name.startsWith(typed));
  }
}

const USAGE =
  "usage: /resolution [on|off|auto|<0.1..1>|<10..100>] — 80 and 0.8 both mean 80%";

/** Parses a scale, accepting a fraction (`0.8`) or a percentage (`80`). */
const parseScale = (argument: string): number | undefined => {
  const value = Number(argument);
  if (!Number.isFinite(value)) return undefined;
  if (value >= 0.1 && value <= 1) return value;
  if (value > 1 && value <= 100) {
    const scale = value / 100;
    return scale >= 0.1 ? scale : undefined;
  }
  return undefined;
};

/** The commands this game currently exposes. */
export const createBowlingCommands = (
  resolution: ResolutionControl,
  fullscreen: FullscreenControl,
): Commander => {
  const resolutionCommand: CommandEntry = {
    description:
      "pin the render resolution, or adapt it to hold 60 fps while it is on",
    args: "on|off|auto|<0.1..1>|<10..100>",
    run: (rest) => {
      const argument = rest[0];
      if (argument === undefined) return resolution.describe();
      if (argument === "on" || argument === "auto") {
        return resolution.setAuto();
      }
      if (argument === "off") {
        return resolution.setFixed(1);
      }
      const scale = parseScale(argument);
      return scale === undefined ? USAGE : resolution.setFixed(scale);
    },
  };

  return new Commander({
    "/fullscreen": {
      description: "enter or leave fullscreen, locking the screen sideways",
      args: "true|false [landscape|portrait]",
      run: async ([want, wanted]) => {
        const orientation: ScreenOrientation =
          wanted === "portrait" ? "portrait" : "landscape";
        const shouldRequest =
          want === undefined ? !fullscreen.active : want !== "false";
        return shouldRequest
          ? fullscreen.enter(orientation)
          : fullscreen.exit();
      },
    },
    "/render:resolution": resolutionCommand,
    "/resolution": {
      ...resolutionCommand,
      description: "alias for /render:resolution — e.g. /resolution 80",
    },
  });
};
