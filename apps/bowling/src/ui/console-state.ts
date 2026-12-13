import { createSignal } from "solid-js";

/**
 * Whether the debug console is showing. Kept outside the component so the
 * HUD's toggle button can open it — on a touch device there is no keyboard
 * with a `/` to press.
 */
const [open, setOpen] = createSignal(false);

export const consoleOpen = open;
export const setConsoleOpen = setOpen;
export const toggleConsole = (): void => {
  setOpen((value) => !value);
};
