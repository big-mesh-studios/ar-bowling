/**
 * Game audio on Howler.js. Procedural sounds are synthesized offline by
 * `scripts/render-sounds.mjs` and shipped as OGG files under
 * `public/sounds/`; the pin hit/clatter/pin storm sounds are royalty-free
 * bowling pin effects shipped as OGG. Nothing requires network assets
 * beyond shipped files.
 *
 * Sounds: throw release, rolling (looping, speed-modulated), pin strikes
 * and clatter, bumper bounces, gutter, strike/spare fanfares, frame +
 * game completion.
 */

import { Howl, Howler } from "howler";

export type SoundName =
  | "throw"
  | "pin-hit"
  | "pin-clatter-1"
  | "pin-clatter-2"
  | "pin-clatter-3"
  | "pin-strike"
  | "bumper"
  | "gutter"
  | "strike"
  | "spare"
  | "frame"
  | "game-over"
  | "rolling";

const SOUND_NAMES: readonly SoundName[] = [
  "throw",
  "pin-hit",
  "pin-clatter-1",
  "pin-clatter-2",
  "pin-clatter-3",
  "pin-strike",
  "bumper",
  "gutter",
  "strike",
  "spare",
  "frame",
  "game-over",
  "rolling",
];

const CLATTER_VARIANTS = [
  "pin-clatter-1",
  "pin-clatter-2",
  "pin-clatter-3",
] as const;

const clamp = (value: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, value));

/**
 * Creates and resumes Howler's AudioContext while the browser still sees a
 * user gesture. The world is built after the loading screen paints, so
 * `GameAudio.unlock()` alone would arrive too late on browsers that require
 * the resume call to be inside the click.
 */
export const primeAudio = (): void => {
  const volume = Howler.volume();
  Howler.volume(volume);
  const context = Howler.ctx as AudioContext | undefined;
  if (context?.state === "suspended") void context.resume();
};

export class GameAudio {
  private readonly sounds = new Map<SoundName, Howl>();
  private readonly rolling: Howl;
  private rollingPlaying = false;
  private muted = false;
  private unlocked = false;
  private disposed = false;
  private lastClatterAt = 0;
  private lastBumperAt = 0;
  private lastContactSoundAt = 0;

  constructor() {
    const base = new URL("sounds/", document.baseURI).href;
    for (const name of SOUND_NAMES) {
      if (name === "rolling") continue;
      this.sounds.set(
        name,
        new Howl({ src: [`${base}${name}.ogg`], volume: 0.8, preload: true }),
      );
    }
    this.rolling = new Howl({
      src: [`${base}rolling.ogg`],
      volume: 0,
      loop: true,
      preload: true,
    });
  }

  get isMuted(): boolean {
    return this.muted;
  }

  /** Call inside a user gesture. Resumes the audio context. */
  unlock(): void {
    if (this.disposed) return;
    this.unlocked = true;
    const context = Howler.ctx as AudioContext | undefined;
    if (context?.state === "suspended") void context.resume();
  }

  private now(): number {
    const context = Howler.ctx as AudioContext | undefined;
    return context?.currentTime ?? performance.now() / 1000;
  }

  /** Called every frame: ball speed in m/s, whether in a gutter. */
  setRolling(speed: number, inGutter = false, active = true): void {
    if (!this.unlocked || this.disposed) return;
    const level = active ? clamp(speed / 5, 0, 1) : 0;
    const target = level * (inGutter ? 0.45 : 1) * 0.5;
    this.rolling.volume(target);
    // Playback rate tracks speed; Howler `rate`.
    this.rolling.rate(clamp(0.8 + level * 0.5, 0.5, 1.4));
    if (target > 0.01 && !this.rollingPlaying) {
      this.rolling.play();
      this.rollingPlaying = true;
    } else if (target <= 0.01 && this.rollingPlaying) {
      // Keep the loop warm but silent; avoids retrigger clicks.
      this.rolling.volume(0);
    }
  }

  play(name: SoundName, options: { gain?: number; rate?: number } = {}): void {
    if (!this.unlocked || this.muted || this.disposed || name === "rolling") {
      return;
    }
    const sound = this.sounds.get(name);
    if (sound === undefined) return;
    const id = sound.play();
    sound.volume(clamp(options.gain ?? 0.8, 0, 1.5), id);
    sound.rate(clamp(options.rate ?? 1, 0.25, 4), id);
  }

  throwRelease(): void {
    this.play("throw", { gain: 0.85 });
  }

  /** A pin (or pins) were struck. `speed` scales intensity. */
  pinContact(speed: number, kind: "pin" | "pin-pin" = "pin"): void {
    const now = this.now();
    if (now - this.lastContactSoundAt < 0.035) return;
    this.lastContactSoundAt = now;
    const intensity = clamp(speed / 4, 0.15, 1);

    if (kind === "pin") {
      this.play("pin-hit", {
        gain: intensity,
        rate: 0.92 + Math.random() * 0.16,
      });
    }
    if (now - this.lastClatterAt > 0.05) {
      this.lastClatterAt = now;
      const variant =
        CLATTER_VARIANTS[Math.floor(Math.random() * CLATTER_VARIANTS.length)]!;
      this.play(variant, {
        gain: intensity * 0.7,
        rate: 0.9 + Math.random() * 0.25,
      });
    }
  }

  /** Dense pin explosion; call when many pins went down at once. */
  pinStorm(pinsKnocked: number): void {
    const intensity = clamp(pinsKnocked / 10, 0.3, 1);
    this.play("pin-strike", { gain: intensity });
  }

  /** Ball came to rest against pins with a strike. */
  strike(): void {
    this.play("strike", { gain: 0.95 });
  }

  spare(): void {
    this.play("spare", { gain: 0.85 });
  }

  bumperHit(speed: number): void {
    const now = this.now();
    if (now - this.lastBumperAt < 0.07) return;
    this.lastBumperAt = now;
    this.play("bumper", {
      gain: clamp(speed / 4, 0.25, 1),
      rate: 0.95 + Math.random() * 0.1,
    });
  }

  gutter(): void {
    this.play("gutter", { gain: 0.8 });
  }

  frameComplete(): void {
    this.play("frame", { gain: 0.5 });
  }

  gameComplete(): void {
    this.play("game-over", { gain: 0.95 });
  }

  toggleMuted(): boolean {
    this.muted = !this.muted;
    Howler.mute(this.muted);
    return this.muted;
  }

  dispose(): void {
    this.disposed = true;
    this.rolling.stop();
    this.rollingPlaying = false;
    for (const sound of this.sounds.values()) sound.unload();
    this.rolling.unload();
  }
}
