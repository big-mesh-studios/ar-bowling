/**
 * Staged bowling input.
 *
 * Address flow (3 steps): position -> aim -> power.
 *   - Move the mouse / drag to adjust the current step.
 *   - Left click confirms position/aim and starts power charge; release throws.
 *   - Right click or Escape steps back (or cancels charge).
 *   - Mouse click on the lane requests pointer lock for smooth drag input.
 *
 * Keyboard fallback:
 *   A / D      shuffle (position)
 *   ← / →      aim
 *   Q / E      hook
 *   Space/Enter hold = charge/throw (power step)
 *   C camera, M mute
 */

export interface InputHandlers {
  canInteract(): boolean;
  getStep(): "position" | "aim" | "power";
  onMove(dx: number, dy: number): void;
  onConfirmStep(): void;
  onBack(): void;
  onChargeStart(): void;
  onChargeRelease(): void;
  onChargeCancel(): void;
  /** Optional: pointer movement while charging (easter-egg loft pitch). */
  onChargeMove?(dx: number, dy: number): void;
  onOrbit(deltaX: number, deltaY: number): void;
  onZoom(delta: number): void;
  onCycleCamera(): void;
  onToggleAudio(): void;
}

export function createBowlingInput(
  canvas: HTMLCanvasElement,
  handlers: InputHandlers,
): () => void {
  let chargingPointer = -1;
  let orbitPointer = -1;
  let lastOrbitX = 0;
  let lastOrbitY = 0;
  let dragPointer = -1;
  let lockClickPointer = -1;
  let pointerLocked = false;
  let lastDragX = 0;
  let lastDragY = 0;
  let pointerDownX = 0;
  let pointerDownY = 0;
  let pointerDragged = false;
  const activePointers = new Map<number, { x: number; y: number }>();

  let spaceHeld = false;
  let enterHeld = false;

  const heldKeys = new Set<string>();
  let repeatFrame = 0;

  const CONTROL_KEYS = new Set([
    "KeyA",
    "KeyD",
    "ArrowLeft",
    "ArrowRight",
    "KeyQ",
    "KeyE",
  ]);

  const tickKeys = (): void => {
    if (heldKeys.size === 0) {
      repeatFrame = 0;
      return;
    }
    const left = heldKeys.has("KeyA") || heldKeys.has("ArrowLeft") ? -1 : 0;
    const right = heldKeys.has("KeyD") || heldKeys.has("ArrowRight") ? 1 : 0;
    const dir = left + right;
    if (dir !== 0) {
      // Map keys to current step: arrows/A/D move horizontally.
      handlers.onMove(dir * 6, 0);
    }
    const hookLeft = heldKeys.has("KeyQ") ? -1 : 0;
    const hookRight = heldKeys.has("KeyE") ? 1 : 0;
    if (hookLeft + hookRight !== 0) {
      // Hook is a secondary nudge; emit as small horizontal move when in aim/power.
      // App can interpret; we also support it via onMove in aim step as fine adjust? 
      // We'll just expose through a custom event by using onMove with dy=0 marker via shift isn't possible.
      // Simpler: treat Q/E as small aim moves when not in position.
      if (handlers.getStep() !== "position") handlers.onMove((hookLeft + hookRight) * 1.5, 0);
    }
    repeatFrame = requestAnimationFrame(tickKeys);
  };

  const startRepeat = (): void => {
    if (repeatFrame === 0) repeatFrame = requestAnimationFrame(tickKeys);
  };
  const stopRepeat = (): void => {
    if (heldKeys.size === 0 && repeatFrame !== 0) {
      cancelAnimationFrame(repeatFrame);
      repeatFrame = 0;
    }
  };

  const requestLock = (): void => {
    if (document.pointerLockElement !== canvas && canvas.requestPointerLock) {
      canvas.requestPointerLock();
    }
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement | null;
    if (target?.closest("input, textarea, select, button")) return;

    if (CONTROL_KEYS.has(event.code)) {
      event.preventDefault();
      if (!event.repeat) {
        heldKeys.add(event.code);
        startRepeat();
      }
      return;
    }

    if (event.code === "Space" || event.code === "Enter") {
      event.preventDefault();
      const isSpace = event.code === "Space";
      const held = isSpace ? spaceHeld : enterHeld;
      if (!event.repeat && !held) {
        if (isSpace) spaceHeld = true;
        else enterHeld = true;
        if (handlers.getStep() === "power") {
          handlers.onChargeStart();
        } else {
          handlers.onConfirmStep();
        }
      }
      return;
    }

    if (event.code === "Escape") {
      // Browser exits pointer lock on Escape; treat as unlock, not a step-back.
      if (pointerLocked) {
        pointerLocked = false;
      } else {
        event.preventDefault();
        handlers.onBack();
      }
      return;
    }

    if (event.code === "Backspace") {
      event.preventDefault();
      handlers.onBack();
      return;
    }

    if (event.code === "KeyC" && !event.repeat) handlers.onCycleCamera();
    if (event.code === "KeyM" && !event.repeat) handlers.onToggleAudio();
  };

  const onKeyUp = (event: KeyboardEvent): void => {
    if (CONTROL_KEYS.has(event.code)) {
      event.preventDefault();
      heldKeys.delete(event.code);
      stopRepeat();
      return;
    }
    if (event.code === "Space") {
      event.preventDefault();
      if (spaceHeld) {
        spaceHeld = false;
        if (handlers.getStep() === "power") handlers.onChargeRelease();
      }
      return;
    }
    if (event.code === "Enter") {
      event.preventDefault();
      if (enterHeld) {
        enterHeld = false;
        if (handlers.getStep() === "power") handlers.onChargeRelease();
      }
    }
  };

  const onBlur = (): void => {
    heldKeys.clear();
    stopRepeat();
    pointerLocked = false;
    if (spaceHeld) {
      spaceHeld = false;
      handlers.onChargeCancel();
    }
    if (enterHeld) {
      enterHeld = false;
      handlers.onChargeCancel();
    }
    if (chargingPointer !== -1) {
      chargingPointer = -1;
      handlers.onChargeCancel();
    }
  };

  const isLocked = (): boolean => pointerLocked;

  const onPointerDown = (event: PointerEvent): void => {
    activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture can fail in some browsers/lock states.
    }

    // Two-pointer orbit on touch.
    if (activePointers.size === 2) {
      if (chargingPointer !== -1) {
        chargingPointer = -1;
        handlers.onChargeCancel();
      }
      const points = [...activePointers.values()];
      orbitPointer = event.pointerId;
      lastOrbitX = (points[0]!.x + points[1]!.x) / 2;
      lastOrbitY = (points[0]!.y + points[1]!.y) / 2;
      return;
    }

    // Right mouse button = back.
    if (event.pointerType === "mouse" && event.button === 2) {
      handlers.onBack();
      return;
    }

    // Middle mouse = orbit.
    if (event.pointerType === "mouse" && event.button === 1) {
      orbitPointer = event.pointerId;
      lastOrbitX = event.clientX;
      lastOrbitY = event.clientY;
      return;
    }

    if (event.button !== 0 && event.pointerType === "mouse") return;

    if (!handlers.canInteract()) return;

    const step = handlers.getStep();
    if (step === "power") {
      if (event.pointerType === "mouse" && !pointerLocked) {
        requestLock();
        pointerLocked = true;
        // Lock-acquiring click should not also start charging.
        return;
      }
      chargingPointer = event.pointerId;
      lastDragX = event.clientX;
      lastDragY = event.clientY;
      handlers.onChargeStart();
      return;
    }

    // position/aim: drag to adjust, confirm on click release if it wasn't a drag.
    const wasLocked = pointerLocked;
    if (event.pointerType === "mouse" && !pointerLocked) {
      requestLock();
      pointerLocked = true;
    }
    dragPointer = event.pointerId;
    // If this mouse click is the one acquiring lock, don't confirm on release.
    lockClickPointer = (event.pointerType === "mouse" && !wasLocked) ? event.pointerId : -1;
    lastDragX = event.clientX;
    lastDragY = event.clientY;
    pointerDownX = event.clientX;
    pointerDownY = event.clientY;
    pointerDragged = false;
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (activePointers.has(event.pointerId)) {
      activePointers.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      });
    }

    if (orbitPointer === event.pointerId) {
      if (activePointers.size === 2) {
        const points = [...activePointers.values()];
        const cx = (points[0]!.x + points[1]!.x) / 2;
        const cy = (points[0]!.y + points[1]!.y) / 2;
        handlers.onOrbit(cx - lastOrbitX, cy - lastOrbitY);
        lastOrbitX = cx;
        lastOrbitY = cy;
      } else {
        const dx = isLocked() ? event.movementX : event.clientX - lastOrbitX;
        const dy = isLocked() ? event.movementY : event.clientY - lastOrbitY;
        handlers.onOrbit(dx, dy);
        lastOrbitX = event.clientX;
        lastOrbitY = event.clientY;
      }
      return;
    }

    const dx = isLocked() ? event.movementX : event.clientX - lastDragX;
    const dy = isLocked() ? event.movementY : event.clientY - lastDragY;

    if (dragPointer === event.pointerId) {
      if (!isLocked()) {
        const totalDx = event.clientX - pointerDownX;
        const totalDy = event.clientY - pointerDownY;
        if (Math.hypot(totalDx, totalDy) > 6) pointerDragged = true;
      } else {
        // Any movement in lock mode counts as adjustment.
        if (dx !== 0 || dy !== 0) pointerDragged = true;
      }
      if (dx !== 0 || dy !== 0) handlers.onMove(dx, dy);
      lastDragX = event.clientX;
      lastDragY = event.clientY;
      return;
    }

    // Easter egg: moving up while charging adds loft to the throw.
    if (chargingPointer === event.pointerId) {
      if (handlers.onChargeMove && (dx !== 0 || dy !== 0)) {
        handlers.onChargeMove(dx, dy);
      }
      lastDragX = event.clientX;
      lastDragY = event.clientY;
      return;
    }

    // In pointer lock mode with no active drag pointer (e.g. after confirming into
    // a new step), still allow movement to adjust.
    if (isLocked() && handlers.canInteract() && chargingPointer === -1) {
      if (dx !== 0 || dy !== 0) handlers.onMove(dx, dy);
    }
  };

  const onPointerUp = (event: PointerEvent): void => {
    activePointers.delete(event.pointerId);
    try {
      if (canvas.hasPointerCapture(event.pointerId)) {
        canvas.releasePointerCapture(event.pointerId);
      }
    } catch {
      // ignore
    }
    if (orbitPointer === event.pointerId) {
      orbitPointer = -1;
      return;
    }
    if (chargingPointer === event.pointerId) {
      chargingPointer = -1;
      handlers.onChargeRelease();
      return;
    }
    if (dragPointer === event.pointerId) {
      const wasLockClick = lockClickPointer === event.pointerId;
      dragPointer = -1;
      lockClickPointer = -1;
      if (event.pointerType === "mouse") {
        // Ignore confirm when no pointer lock, or this was the lock-acquiring click.
        if (!wasLockClick && isLocked()) handlers.onConfirmStep();
      } else {
        // Touch/pen: drag to adjust, lift to confirm.
        handlers.onConfirmStep();
      }
    }
  };

  const onPointerCancel = (event: PointerEvent): void => {
    activePointers.delete(event.pointerId);
    if (orbitPointer === event.pointerId) orbitPointer = -1;
    if (dragPointer === event.pointerId) {
      dragPointer = -1;
      lockClickPointer = -1;
    }
    if (chargingPointer === event.pointerId) {
      chargingPointer = -1;
      handlers.onChargeCancel();
    }
  };

  const onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    handlers.onZoom(event.deltaY);
  };

  const onContextMenu = (event: Event): void => event.preventDefault();

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerCancel);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  canvas.addEventListener("contextmenu", onContextMenu);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);

  return () => {
    cancelAnimationFrame(repeatFrame);
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("pointermove", onPointerMove);
    canvas.removeEventListener("pointerup", onPointerUp);
    canvas.removeEventListener("pointercancel", onPointerCancel);
    canvas.removeEventListener("wheel", onWheel);
    canvas.removeEventListener("contextmenu", onContextMenu);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("blur", onBlur);
  };
}
