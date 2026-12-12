import { Show } from "solid-js";
import { hud } from "./state";

export function Toast() {
  return (
    <Show when={hud().toast}>
      {(toast) => (
        <div class={["toast", `toast-${toast().tone}`]} role="status">
          {toast().text}
        </div>
      )}
    </Show>
  );
}
