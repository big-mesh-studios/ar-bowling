/**
 * Keyboard, mouse and touchscreen input.
 *
 * Keyboard:
 *   A / D          shuffle across the foul line (left / right)
 *   ← / →          adjust aim
 *   Q / E          adjust hook (lateral spin)
 *   Space          hold to charge, release to throw
 *   Enter          hold-to-charge alias
 *   C              cycle camera
 *   M              toggle sound
 *
 * Pointer (mouse or touch):
 *   press-and-hold on the lane to charge, release to throw
 *   horizontal drag while charging adjusts aim
 *   right-drag (or two-finger drag on touch) orbits the camera
 *   wheel / pinch zooms
 *
 * On-screen HUD buttons (touch-friendly) drive the same callbacks.
 */

export interface InputHandlers {
  onChargeStart(): void;
  onChargeRelease(): void;
  onChargeCancel(): void;
  onAim(direction: number): void;
  onShuffle(direction: number): void;
  onHook(direction: number): void;
  onOrbit(deltaX: number, deltaY: number): void;
  onZoom(delta: number): void;
  onCycleCamera(): void;
  onToggleAudio(): void;
  canCharge(): boolean;
}

export function createBowlingInput(
  canvas: HTMLCanvasElement,
  handlers: InputHandlers,
): () => void {
  let chargingPointer = -1;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let lastDragAimX = 0;
  let orbitPointer = -1;
  let lastOrbitX = 0;
  let lastOrbitY = 0;
  const activePointers = new Map<number, { x: number; y: number }>();

  let spaceHeld = false;
  let enterHeld = false;

  const keyShuffle = new Set<string>();
  let shuffleFrame = 0;
  let shuffleHeld = 0;

  const shuffleTick = (): void => {
    shuffleHeld += 1;
    const left = keyShuffle.has("KeyA") ? -1 : 0;
    const right = keyShuffle.has("KeyD") ? 1 : 0;
    const direction = left + right;
    if (direction !== 0) handlers.onShuffle(direction);
    // Aim repeat.
    const aimLeft = keyShuffle.has("ArrowLeft") ? -1 : 0;
    const aimRight = keyShuffle.has("ArrowRight") ? 1 : 0;
    const aimDirection = aimLeft + aimRight;
    if (aimDirection !== 0) handlers.onAim(aimDirection);
    const hookLeft = keyShuffle.has("KeyQ") ? -1 : 0;
    const hookRight = keyShuffle.has("KeyE") ? 1 : 0;
    const hookDirection = hookLeft + hookRight;
    if (hookDirection !== 0) handlers.onHook(hookDirection);
    shuffleFrame = requestAnimationFrame(shuffleTick);
  };

  const startShuffleLoop = (): void => {
    if (shuffleFrame === 0) shuffleFrame = requestAnimationFrame(shuffleTick);
  };
  const stopShuffleLoop = (): void => {
    if (keyShuffle.size === 0 && shuffleFrame !== 0) {
      cancelAnimationFrame(shuffleFrame);
      shuffleFrame = 0;
    }
  };

  const CONTROL_KEYS = new Set([
    "KeyA",
    "KeyD",
    "ArrowLeft",
    "ArrowRight",
    "KeyQ",
    "KeyE",
  ]);

  const onKeyDown = (event: KeyboardEvent): void => {
    // Never steal keys from form fields.
    const target = event.target as HTMLElement | null;
    if (target?.closest("input, textarea, select, button")) return;

    if (CONTROL_KEYS.has(event.code)) {
      event.preventDefault();
      if (!event.repeat) {
        keyShuffle.add(event.code);
        startShuffleLoop();
      }
      return;
    }

    if (event.code === "Space") {
      event.preventDefault();
      if (!event.repeat && !spaceHeld) {
        spaceHeld = true;
        handlers.onChargeStart();
      }
      return;
    }
    if (event.code === "Enter") {
      event.preventDefault();
      if (!event.repeat && !enterHeld) {
        enterHeld = true;
        handlers.onChargeStart();
      }
      return;
    }
    if (event.code === "KeyC" && !event.repeat) handlers.onCycleCamera();
    if (event.code === "KeyM" && !event.repeat) handlers.onToggleAudio();
  };

  const onKeyUp = (event: KeyboardEvent): void => {
    if (CONTROL_KEYS.has(event.code)) {
      event.preventDefault();
      keyShuffle.delete(event.code);
      stopShuffleLoop();
      return;
    }
    if (event.code === "Space") {
      event.preventDefault();
      if (spaceHeld) {
        spaceHeld = false;
        handlers.onChargeRelease();
      }
      return;
    }
    if (event.code === "Enter") {
      event.preventDefault();
      if (enterHeld) {
        enterHeld = false;
        handlers.onChargeRelease();
      }
    }
  };

  const onBlur = (): void => {
    keyShuffle.clear();
    stopShuffleLoop();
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

  // --- Pointer ------------------------------------------------------------
  const onPointerDown = (event: PointerEvent): void => {
    activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    canvas.setPointerCapture(event.pointerId);

    // Two-pointer orbit on touch; right-drag orbit on mouse.
    if (activePointers.size === 2) {
      // Cancel charge if a second finger arrives; it's an orbit gesture.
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

    if (event.pointerType === "mouse" && event.button === 2) {
      orbitPointer = event.pointerId;
      lastOrbitX = event.clientX;
      lastOrbitY = event.clientY;
      return;
    }
    if (event.button !== 0 && event.pointerType === "mouse") return;

    chargingPointer = event.pointerId;
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
    lastDragAimX = event.clientX;
    handlers.onChargeStart();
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
        handlers.onOrbit(
          event.clientX - lastOrbitX,
          event.clientY - lastOrbitY,
        );
        lastOrbitX = event.clientX;
        lastOrbitY = event.clientY;
      }
      return;
    }

    if (chargingPointer === event.pointerId) {
      // Horizontal drag while charging adjusts aim.
      const dx = event.clientX - lastDragAimX;
      lastDragAimX = event.clientX;
      if (Math.abs(dx) > 0.5) handlers.onAim(dx * 0.06);
      lastPointerX = event.clientX;
      lastPointerY = event.clientY;
    }
  };

  const onPointerUp = (event: PointerEvent): void => {
    activePointers.delete(event.pointerId);
    if (canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
    if (orbitPointer === event.pointerId) {
      orbitPointer = -1;
      return;
    }
    if (chargingPointer === event.pointerId) {
      chargingPointer = -1;
      handlers.onChargeRelease();
    }
  };

  const onPointerCancel = (event: PointerEvent): void => {
    activePointers.delete(event.pointerId);
    if (orbitPointer === event.pointerId) orbitPointer = -1;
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
    cancelAnimationFrame(shuffleFrame);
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
