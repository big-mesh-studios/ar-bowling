import { consoleOpen, toggleConsole } from "./console-state";

/**
 * The HUD's debug-console toggle. A phone has no `/` key, so the console would
 * otherwise be unreachable there; the button opens the same bottom sheet the
 * keyboard shortcut does.
 */
export function ConsoleButton() {
  return (
    <button
      type="button"
      class="icon-button console-button"
      aria-label={consoleOpen() ? "Close debug console" : "Open debug console"}
      aria-pressed={consoleOpen() ? "true" : "false"}
      title="Debug console"
      onClick={toggleConsole}
    >
      <span aria-hidden="true">&gt;_</span>
    </button>
  );
}
