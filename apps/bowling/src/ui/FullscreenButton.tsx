import { createSignal, onSettled } from "solid-js";
import { fullscreen } from "./fullscreen";

/**
 * The fullscreen toggle in the top bar. It shares the fullscreen control,
 * and follows `fullscreenchange` so leaving with Escape or the browser's
 * own affordance keeps the icon honest.
 */
export function FullscreenButton() {
  const [active, setActive] = createSignal(fullscreen.active);

  onSettled(() => {
    const update = (): void => {
      setActive(fullscreen.active);
    };
    update();
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  });

  return (
    <button
      type="button"
      class={["icon-button", { "fullscreen-on": active() }]}
      aria-label={active() ? "Leave fullscreen" : "Enter fullscreen"}
      aria-pressed={active() ? "true" : "false"}
      title={active() ? "Leave fullscreen" : "Fullscreen"}
      onClick={() => {
        void (active() ? fullscreen.exit() : fullscreen.enter());
      }}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        {active() ? (
          <>
            <path d="M8 3v3a2 2 0 0 1-2 2H3" />
            <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
            <path d="M3 16h3a2 2 0 0 1 2 2v3" />
            <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
          </>
        ) : (
          <>
            <path d="M8 3H5a2 2 0 0 0-2 2v3" />
            <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
            <path d="M3 16v3a2 2 0 0 0 2 2h3" />
            <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
          </>
        )}
      </svg>
    </button>
  );
}
