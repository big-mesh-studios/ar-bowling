/**
 * Tournament-style bowling commentary.
 *
 * Browser speech synthesis with ar-golf's tiny tone-annotation language:
 * `[[pitch=1.18 rate=1.06]]Phrase one.|Phrase two.` — `|` starts a new
 * utterance; `[[key=value …]]` sets pitch, rate, volume, pause. Phrases are
 * spoken as separate utterances; no SSML reliance.
 *
 * Cues cover frame starts, turns, pinfall, strikes, spares, splits, gutters,
 * opens, frame + match completion. Context values interpolate `{name}`.
 */

export interface SpeechSegment {
  readonly text: string;
  readonly pitch: number;
  readonly rate: number;
  readonly volume: number;
  /** Milliseconds to wait before the next segment. */
  readonly pause: number;
}

export interface CommentaryContext {
  readonly player?: string;
  readonly frame?: number;
  readonly roll?: number;
  readonly pinfall?: number;
  readonly pinsKnocked?: number;
  readonly remaining?: number;
  readonly score?: number;
  readonly nextPlayer?: string;
  readonly leader?: string;
  readonly players?: number;
  readonly winner?: string;
}

export type CommentaryCue =
  | "matchStart"
  | "playerTurn"
  | "frameStart"
  | "release"
  | "strike"
  | "spare"
  | "open"
  | "gutter"
  | "manyPins"
  | "fewPins"
  | "missedSpare"
  | "split"
  | "frameOver"
  | "matchOver";

const DEFAULT_SPEECH: Omit<SpeechSegment, "text"> = {
  pitch: 0.98,
  rate: 1.02, // tournament pace
  volume: 0.95,
  pause: 0,
};

const LINES: Record<CommentaryCue, readonly string[]> = {
  matchStart: [
    "[[pitch=1.08 rate=1.04]]Welcome to Neon Lanes!|[[pitch=0.98]]Tonight we've got {players} bowlers.|Let's get things rolling.",
    "Good evening, ladies and gentlemen!|[[pitch=1.04]]Neon Lanes is lit, the pins are set,|and we're ready for frame one.",
    "[[pitch=1.02]]Tournament time.|{players} players on the cards.|Here we go.",
  ],
  playerTurn: [
    "[[pitch=1.04]]{player} at the line.|It's your turn.",
    "That's {player} up.|[[pitch=0.98]]Let's see what they can do.",
    "[[pitch=1.02]]{player} has the lane.|Here we go.",
  ],
  frameStart: [
    "Frame {frame}.|[[pitch=1.04]]{player} comes up.",
    "[[pitch=1.02]]On to frame {frame} for {player}.",
    "Frame {frame}.|[[pitch=0.98]]{player} steps onto the approach.",
  ],
  release: [
    "[[pitch=0.98]]{player} sends it down.",
    "And away it goes.",
    "[[pitch=1.0]]Rolling.",
  ],
  strike: [
    "[[pitch=1.18 rate=1.08]]STRIKE!|[[pitch=1.1]]Bowled 'em all!",
    "[[pitch=1.22 rate=1.1]]That's a strike!|Clean sweep of the pins!",
    "[[pitch=1.2 rate=1.06]]Oh, that's pure!|[[pitch=1.08]]Strike!|What a shot from {player}!",
    "[[pitch=1.16 rate=1.08]]STRIKE!|[[pitch=0.98]]{player} makes it look easy.",
    "[[pitch=1.2]]Clean it up!|[[pitch=1.1]]Strike for {player}!",
    "[[pitch=1.14 rate=1.06]]The whole triangle's down!|[[pitch=1.08]]Strike!",
  ],
  spare: [
    "[[pitch=1.08 rate=1.02]]And a spare!|[[pitch=1.0]]{pinfall} more pins down.",
    "[[pitch=1.1]]Make it a spare!|[[pitch=0.98]]Cleaned up nicely.",
    "[[pitch=1.06]]Spare!|{player} picks up the rest.",
    "[[pitch=1.08]]That'll do!|Spare for {player}.",
  ],
  open: [
    "[[pitch=0.94]]An open frame.|[[pitch=0.98]]{remaining} left standing.",
    "That leaves {remaining} pins.|[[pitch=0.96]]Not quite.",
    "[[pitch=0.94 rate=0.98]]Open frame.|{pinfall} pins picked up, {remaining} left.",
    "[[pitch=0.92]]The pins are still standing.|{remaining} left.",
  ],
  gutter: [
    "[[pitch=0.9 rate=0.95]]Ooh. Gutter ball.|[[pitch=0.94]]Nothing to show there.",
    "[[pitch=0.92]]Into the gutter!|[[pitch=0.96]]No pins this roll.",
    "[[pitch=0.9]]Splash.|Gutter ball for {player}.",
    "[[pitch=0.92]]Right into the gutter.|[[pitch=0.96]]Zero pinfall.",
  ],
  manyPins: [
    "[[pitch=1.1 rate=1.04]]What a shot!|[[pitch=1.06]]{pinfall} pins down!",
    "[[pitch=1.08]]Great pin action!|{pinfall} knocked over.",
    "[[pitch=1.12 rate=1.04]]The pins are scattering!|[[pitch=1.04]]{pinfall} down.",
    "[[pitch=1.06]]Oh, what a hit!|{pinfall} pins!",
  ],
  fewPins: [
    "[[pitch=0.94]]Only {pinfall} pin{{s}}.|[[pitch=0.96]]Careful work needed.",
    "[[pitch=0.92]]Just {pinfall} this roll.|[[pitch=0.96]]Clean up time.",
    "[[pitch=0.94]]{pinfall} pin{{s}} picked up.|[[pitch=0.96]]{remaining} still standing.",
  ],
  missedSpare: [
    "[[pitch=0.94]]So close!|[[pitch=0.98]]{remaining} left.",
    "[[pitch=0.92]]Couldn't convert.|[[pitch=0.96]]{remaining} remaining.",
    "[[pitch=0.92]]Missed the spare.|[[pitch=0.96]]{remaining} pins.",
  ],
  split: [
    "[[pitch=0.96 rate=0.98]]Uh oh.|[[pitch=0.94]]That leaves a split.",
    "[[pitch=0.94]]A split's left!|[[pitch=0.96]]Something to clean up.",
    "[[pitch=0.92]]What's left is a split.|[[pitch=0.96]]Tough make.",
  ],
  frameOver: [
    "Frame {frame} done for {player}.|[[pitch=1.0]]Scoreboard shows {score}.",
    "[[pitch=1.0]]That's frame {frame}.|{player} sits on {score}.",
    "Frame complete.|[[pitch=1.02]]{player} has {score}.",
  ],
  matchOver: [
    "[[pitch=1.08 rate=1.0]]That's the match!|[[pitch=1.04]]Final scores on the board.",
    "[[pitch=1.1]]And that's a wrap!|[[pitch=1.04]]Congratulations to {winner}.",
    "[[pitch=1.06]]Match complete!|[[pitch=1.02]]What a game.",
  ],
};

/** Parses annotation markup into timed speech segments. */
export const parseToneText = (text: string): SpeechSegment[] =>
  text
    .split("|")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => {
      let payload = part;
      const segment = { ...DEFAULT_SPEECH, text: "" };
      const annotation = /^\[\[([^\]]*)\]\]\s*/.exec(payload);
      if (annotation !== null) {
        payload = payload.slice(annotation[0].length).trim();
        for (const token of annotation[1]!.split(/[\s,]+/)) {
          const [key, raw] = token.split("=");
          const value = Number(raw);
          if (!Number.isFinite(value)) continue;
          switch (key) {
            case "pitch":
              segment.pitch = Math.max(0.5, Math.min(2, value));
              break;
            case "rate":
              segment.rate = Math.max(0.5, Math.min(2, value));
              break;
            case "volume":
              segment.volume = Math.max(0, Math.min(1, value));
              break;
            case "pause":
              segment.pause = Math.max(0, Math.min(2000, value));
              break;
          }
        }
      }
      return { ...segment, text: payload };
    })
    .filter((segment) => segment.text.length > 0);

export const formatCommentary = (
  template: string,
  context: CommentaryContext,
): string => {
  // Simple `{{s}}` pluralization hook + `{key}` interpolation.
  const pinfall = context.pinfall ?? context.pinsKnocked ?? 0;
  const singular = pinfall === 1;
  const withPlural = template.replace(/\{\{s\}\}/g, singular ? "" : "s");
  return withPlural
    .replace(/\{(\w+)\}/g, (_match, key: string) => {
      const value = context[key as keyof CommentaryContext];
      return value === undefined ? "" : String(value);
    })
    .replace(/\s{2,}/g, " ")
    .trim();
};

export const chooseCommentaryLine = (
  cue: CommentaryCue,
  previous?: string,
  random: () => number = Math.random,
): string => {
  const lines = LINES[cue];
  const choices =
    previous !== undefined && lines.length > 1
      ? lines.filter((line) => line !== previous)
      : lines;
  const index = Math.min(
    choices.length - 1,
    Math.max(0, Math.floor(random() * choices.length)),
  );
  return choices[index]!;
};

export const commentaryLineCount = (cue: CommentaryCue): number =>
  LINES[cue].length;

// ---------------------------------------------------------------------------

function pickVoice(): SpeechSynthesisVoice | undefined {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return undefined;
  }
  const voices = window.speechSynthesis.getVoices();
  if (voices.length === 0) return undefined;
  const preferred = [
    /daniel/i,
    /google uk english male/i,
    /arthur/i,
    /alex/i,
    /google us english/i,
    /samantha/i,
    /rishi/i,
  ];
  for (const pattern of preferred) {
    const match = voices.find(
      (voice) => voice.lang.startsWith("en") && pattern.test(voice.name),
    );
    if (match !== undefined) return match;
  }
  return voices.find((voice) => voice.lang.startsWith("en")) ?? voices[0];
}

export class Commentary {
  private mutedFlag = false;
  private unlocked = false;
  private pending:
    { cue: CommentaryCue; context: CommentaryContext } | undefined;
  private readonly lastLine = new Map<CommentaryCue, string>();
  private speechToken = 0;
  private voice: SpeechSynthesisVoice | undefined;

  get muted(): boolean {
    return this.mutedFlag;
  }

  unlock(): void {
    if (this.unlocked) return;
    this.unlocked = true;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.addEventListener(
        "voiceschanged",
        () => (this.voice = pickVoice()),
      );
      // Prime speech inside the originating user gesture.
      const primer = new SpeechSynthesisUtterance(" ");
      primer.volume = 0;
      window.speechSynthesis.speak(primer);
    }
    this.voice = pickVoice();
    const pending = this.pending;
    this.pending = undefined;
    if (pending !== undefined) this.commentary(pending.cue, pending.context);
  }

  setMuted(muted: boolean): void {
    this.mutedFlag = muted;
    if (muted) this.cancelSpeech();
  }

  commentary(cue: CommentaryCue, context: CommentaryContext = {}): void {
    if (this.mutedFlag || typeof window === "undefined") return;
    if (!("speechSynthesis" in window)) return;
    if (!this.unlocked) {
      this.pending = { cue, context };
      return;
    }
    const previous = this.lastLine.get(cue);
    const line = chooseCommentaryLine(cue, previous);
    this.lastLine.set(cue, line);
    this.speak(parseToneText(formatCommentary(line, context)));
  }

  cancelSpeech(): void {
    this.speechToken += 1;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  dispose(): void {
    this.cancelSpeech();
  }

  private speak(segments: readonly SpeechSegment[]): void {
    if (segments.length === 0 || this.mutedFlag) return;
    this.speechToken += 1;
    const token = this.speechToken;
    const synthesis = window.speechSynthesis;
    synthesis.cancel();
    this.voice ??= pickVoice();

    const speakAt = (index: number): void => {
      if (token !== this.speechToken || this.mutedFlag) return;
      const segment = segments[index];
      if (segment === undefined) return;
      const utterance = new SpeechSynthesisUtterance(segment.text);
      if (this.voice !== undefined) utterance.voice = this.voice;
      utterance.pitch = segment.pitch;
      utterance.rate = segment.rate;
      utterance.volume = segment.volume;
      utterance.onend = () => {
        if (token !== this.speechToken || this.mutedFlag) return;
        if (segment.pause > 0) {
          window.setTimeout(() => speakAt(index + 1), segment.pause);
        } else {
          speakAt(index + 1);
        }
      };
      utterance.onerror = () => {
        if (token === this.speechToken && !this.mutedFlag) speakAt(index + 1);
      };
      synthesis.speak(utterance);
    };
    speakAt(0);
  }
}
