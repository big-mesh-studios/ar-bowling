import { createEffect, createSignal, For, onSettled, Show } from "solid-js";
import type { CommandHelp, Commander } from "./console-commands";
import { consoleOpen, setConsoleOpen } from "./console-state";
import styles from "./console.module.css";

export interface ConsoleProps {
  readonly commander: Commander;
}

type Entry =
  | { readonly kind: "line"; readonly text: string }
  | { readonly kind: "echo"; readonly text: string }
  | { readonly kind: "help"; readonly commands: readonly CommandHelp[] };

const isEditableTarget = (event: Event): boolean => {
  const element = event.target as HTMLElement | null;
  if (element === null) return false;
  const tag = element.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    element.isContentEditable
  );
};

/**
 * A small on-screen terminal, opened with `/`, backtick or the HUD's toggle
 * button, and closed with Escape. It is deliberately not a major UI surface:
 * the panel is mostly transparent, so a command like `/resolution 80` can be
 * typed while watching the frame rate in the HUD.
 */
export function Console(props: ConsoleProps) {
  const open = consoleOpen;
  const [entries, setEntries] = createSignal<readonly Entry[]>([
    { kind: "line", text: "Bowling debug console — type /help for commands." },
  ]);
  const [value, setValue] = createSignal("");
  const [history, setHistory] = createSignal<readonly string[]>([]);
  const [historyIndex, setHistoryIndex] = createSignal(-1);

  let input: HTMLInputElement | undefined;
  let output: HTMLOutputElement | undefined;

  const openConsole = (prefill = ""): void => {
    setConsoleOpen(true);
    setValue(prefill);
    setHistoryIndex(-1);
  };

  const closeConsole = (): void => {
    setConsoleOpen(false);
    setValue("");
  };

  const submit = async (): Promise<void> => {
    const line = value().trim();
    if (line === "") return;

    const nextHistory = [...history(), line];
    setHistory(nextHistory);
    setHistoryIndex(-1);
    setValue("");
    setEntries((current) => [...current, { kind: "echo", text: line }]);

    if (line === "/clear") {
      setEntries([]);
      return;
    }

    try {
      const result = await props.commander.run(line);
      if (typeof result === "string") {
        if (result === "") return;
        setEntries((current) => [
          ...current,
          ...result
            .split("\n")
            .map((text) => ({ kind: "line" as const, text })),
        ]);
        return;
      }
      setEntries((current) => [...current, { kind: "help", commands: result }]);
    } catch (error) {
      setEntries((current) => [
        ...current,
        {
          kind: "line",
          text: error instanceof Error ? error.message : String(error),
        },
      ]);
    }
  };

  const recall = (direction: -1 | 1): void => {
    const lines = history();
    if (lines.length === 0) return;
    const current = historyIndex();
    let next: number;
    if (direction < 0) {
      next = current === -1 ? lines.length - 1 : Math.max(0, current - 1);
    } else {
      next = current === -1 ? -1 : Math.min(lines.length - 1, current + 1);
    }
    setHistoryIndex(next);
    setValue(next === -1 ? "" : (lines[next] ?? ""));
  };

  const onInputKeyDown = (event: KeyboardEvent): void => {
    // The game reads keys from window listeners, so typing must not also
    // charge a throw or shuffle the bowler.
    event.stopPropagation();

    if (event.key === "Enter") {
      event.preventDefault();
      void submit();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeConsole();
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      recall(-1);
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      recall(1);
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      const matches = props.commander.complete(value());
      if (matches.length === 1) {
        setValue(`${matches[0]!} `);
      }
    }
  };

  onSettled(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return;
      const editable = isEditableTarget(event);
      if (!editable && (event.key === "/" || event.key === "`")) {
        event.preventDefault();
        if (open()) {
          closeConsole();
        } else {
          openConsole(event.key === "/" ? "/" : "");
        }
        return;
      }
      if (event.key === "Escape" && open() && !editable) {
        event.preventDefault();
        closeConsole();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  // Focus the input when the panel opens, including when `/` prefilled it.
  createEffect(
    () => open(),
    (isOpen) => {
      if (!isOpen) return;
      requestAnimationFrame(() => {
        input?.focus();
        const text = value();
        input?.setSelectionRange(text.length, text.length);
      });
    },
  );

  // Keep the newest line in view as commands print.
  createEffect(
    () => entries(),
    () => {
      if (output !== undefined) output.scrollTop = output.scrollHeight;
    },
  );

  return (
    <Show when={open()}>
      <div
        class={styles.backdrop}
        onPointerDown={(event) => {
          if (event.target === event.currentTarget) closeConsole();
        }}
      >
        <section class={styles.panel} aria-label="Debug console">
          <header class={styles.header}>
            <span class={styles.title}>Console</span>
            <span class={styles.hint}>` or / to toggle · Esc to close</span>
            <button class={styles.close} type="button" onClick={closeConsole}>
              Close
            </button>
          </header>

          <output ref={output} class={styles.output}>
            <For each={entries()}>
              {(entry) => {
                if (entry.kind === "help") {
                  return (
                    <dl class={styles.help}>
                      <For each={entry.commands}>
                        {(command) => (
                          <>
                            <dt>{command.name}</dt>
                            <dd>
                              <Show when={command.args}>
                                <span class={styles.args}>{command.args} </span>
                              </Show>
                              {command.description}
                            </dd>
                          </>
                        )}
                      </For>
                    </dl>
                  );
                }
                return (
                  <div class={entry.kind === "echo" ? styles.echo : undefined}>
                    {entry.kind === "echo" ? "> " : ""}
                    {entry.text}
                  </div>
                );
              }}
            </For>
          </output>

          <label class={styles.field}>
            <span class={styles.prompt}>&gt;</span>
            <input
              ref={input}
              class={styles.input}
              value={value()}
              spellcheck={false}
              autocomplete="off"
              placeholder="type a command (/help)"
              onInput={(event) => {
                setHistoryIndex(-1);
                setValue(event.currentTarget.value);
              }}
              onKeyDown={onInputKeyDown}
              onKeyUp={(event) => event.stopPropagation()}
            />
          </label>
        </section>
      </div>
    </Show>
  );
}
