import { useEffect, useRef } from "react";

const STORAGE_KEY = "noct.listWidth";
const DEFAULT_WIDTH = 404;
const MIN_WIDTH = 280;
const MAX_WIDTH = 760;
const READER_MIN_WIDTH = 380;
const HANDLE_WIDTH = 6;

/**
 * Draggable divider between the thread list and the reader. The width lives in
 * a CSS variable so the virtualised list and reader reflow without React state.
 */
export function PaneResizer() {
  const desired = useRef(DEFAULT_WIDTH);
  const applied = useRef(DEFAULT_WIDTH);
  const drag = useRef<{ x: number; width: number } | null>(null);

  const clamp = (width: number) => {
    const sidebar =
      document.querySelector<HTMLElement>(".sidebar")?.getBoundingClientRect().width ?? 244;
    const max = Math.max(
      MIN_WIDTH,
      Math.min(MAX_WIDTH, window.innerWidth - sidebar - READER_MIN_WIDTH - HANDLE_WIDTH),
    );
    return Math.min(max, Math.max(MIN_WIDTH, width));
  };

  const apply = (width: number) => {
    const next = clamp(width);
    applied.current = next;
    document.documentElement.style.setProperty("--list-w", `${next}px`);
  };

  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= MIN_WIDTH) desired.current = saved;
    } catch {
      // private mode, use the default
    }
    apply(desired.current);

    const sync = () => apply(desired.current);
    window.addEventListener("resize", sync);
    const sidebar = document.querySelector<HTMLElement>(".sidebar");
    const observer = sidebar ? new ResizeObserver(sync) : null;
    observer?.observe(sidebar as HTMLElement);

    return () => {
      window.removeEventListener("resize", sync);
      observer?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    drag.current = { x: event.clientX, width: applied.current };
    event.currentTarget.setPointerCapture(event.pointerId);
    document.body.classList.add("resizing");
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    desired.current = drag.current.width + event.clientX - drag.current.x;
    apply(desired.current);
  };

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current = null;
    document.body.classList.remove("resizing");
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // the pointer is already gone
    }
    try {
      localStorage.setItem(STORAGE_KEY, String(Math.round(desired.current)));
    } catch {
      // private mode, ignore
    }
  };

  const reset = () => {
    desired.current = DEFAULT_WIDTH;
    apply(DEFAULT_WIDTH);
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // private mode, ignore
    }
  };

  return (
    <div
      className="pane-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label="Изменить ширину списка писем"
      data-tip="Потяните, чтобы изменить ширину списка; двойной клик — сброс"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={reset}
    />
  );
}
