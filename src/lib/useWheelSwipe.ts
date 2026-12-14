import { useEffect, useRef, type RefObject } from "react";

interface WheelSwipeOptions {
  /** Distance in px that commits the gesture. */
  threshold?: number;
  enabled?: boolean;
  /** Live horizontal offset while the trackpad moves. */
  onProgress: (dx: number) => void;
  /** Crossing the threshold: -1 means swipe left, 1 means swipe right. */
  onTrigger: (direction: -1 | 1) => void;
  /** Gesture ended below the threshold (or was cancelled). */
  onCancel?: () => void;
}

/**
 * macOS trackpads report a horizontal two-finger swipe as `wheel` events with
 * a dominant deltaX; browsers never treat that as a drag. This listens to the
 * native non-passive event so a swipe can drive the same gesture as a mouse
 * drag, without stealing vertical scrolling.
 */
export function useWheelSwipe(
  ref: RefObject<HTMLElement | null>,
  options: WheelSwipeOptions,
) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let accumulated = 0;
    let settle = 0;

    const onWheel = (event: WheelEvent) => {
      const current = optionsRef.current;
      if (current.enabled === false) return;
      if (Math.abs(event.deltaX) < 1) return;
      if (Math.abs(event.deltaX) <= Math.abs(event.deltaY) * 1.2) return;
      event.preventDefault();

      // macOS reports the scroll delta: fingers moving left give a positive
      // deltaX. The row should follow the fingers, so flip the sign and damp
      // the raw trackpad/momentum values before they drive the gesture.
      const step = -event.deltaX * 0.45;
      accumulated = Math.max(-160, Math.min(160, accumulated + step));
      current.onProgress(accumulated);

      // The gesture only counts when it settles: the user can drag back and
      // forth and nothing happens until the trackpad goes quiet.
      window.clearTimeout(settle);
      settle = window.setTimeout(() => {
        const final = accumulated;
        accumulated = 0;
        if (Math.abs(final) >= (current.threshold ?? 80)) {
          current.onTrigger(final < 0 ? -1 : 1);
        } else {
          current.onCancel?.();
        }
      }, 170);
    };

    element.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      element.removeEventListener("wheel", onWheel);
      window.clearTimeout(settle);
    };
  }, [ref]);
}
