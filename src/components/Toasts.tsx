import { useRef, useState } from "react";
import { useMail, type Toast } from "../state/store";
import { useWheelSwipe } from "../lib/useWheelSwipe";

const SWIPE_LIMIT = 64;

function ToastCard({
  toast,
  depth,
  onDismiss,
}: {
  toast: Toast;
  depth: number;
  onDismiss: (id: number) => void;
}) {
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const startX = useRef(0);
  const moved = useRef(false);

  useWheelSwipe(cardRef, {
    enabled: !leaving,
    threshold: 60,
    onProgress: (dx) => setOffset(dx),
    onTrigger: (direction) => {
      setLeaving(true);
      setOffset(direction * 320);
      window.setTimeout(() => onDismiss(toast.id), 160);
    },
    onCancel: () => setOffset(0),
  });

  const finish = (clientX: number) => {
    if (!dragging) return;
    setDragging(false);
    const delta = clientX - startX.current;
    if (Math.abs(delta) > SWIPE_LIMIT) {
      setLeaving(true);
      setOffset(delta > 0 ? 320 : -320);
      window.setTimeout(() => onDismiss(toast.id), 160);
    } else {
      setOffset(0);
    }
  };

  // Older toasts sit behind the front one: slightly smaller and faded, so the
  // stack reads as one folded deck instead of a tall column.
  const scale = 1 - Math.min(depth, 3) * 0.02;

  return (
    <div
      className={`toast${leaving ? " leaving" : ""}${dragging ? " dragging" : ""}`}
      ref={cardRef}
      style={{
        transform: `translateX(${offset}px) scale(${scale})`,
        opacity: leaving ? 0 : 1 - Math.min(depth, 3) * 0.1,
        zIndex: 10 - depth,
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        if ((event.target as HTMLElement).closest(".toast-action")) return;
        startX.current = event.clientX;
        moved.current = false;
        setDragging(true);
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!dragging) return;
        const delta = event.clientX - startX.current;
        if (Math.abs(delta) > 4) moved.current = true;
        setOffset(delta);
      }}
      onPointerUp={(event) => finish(event.clientX)}
      onPointerCancel={() => {
        setDragging(false);
        setOffset(0);
      }}
    >
      <svg className="toast-timer" viewBox="0 0 16 16" aria-hidden="true">
        <circle className="toast-timer-track" cx="8" cy="8" r="6" />
        <circle
          className="toast-timer-ring"
          cx="8"
          cy="8"
          r="6"
          style={{ animationDuration: `${toast.duration}ms` }}
        />
      </svg>
      {toast.text}
      {toast.action && toast.actionLabel && (
        <button
          className="toast-action"
          onClick={() => {
            toast.action?.();
            // remove this toast right away
            useMail.setState((state) => ({
              toasts: state.toasts.filter((item) => item.id !== toast.id),
            }));
          }}
        >
          {toast.actionLabel}
        </button>
      )}
    </div>
  );
}

export function Toasts() {
  const toasts = useMail((s) => s.toasts);
  const dismissToast = useMail((s) => s.dismissToast);
  if (toasts.length === 0) return null;
  return (
    <div className="toast-layer" role="status" aria-live="polite">
      {toasts.map((toast, index) => (
        <ToastCard
          key={toast.id}
          toast={toast}
          depth={toasts.length - 1 - index}
          onDismiss={dismissToast}
        />
      ))}
    </div>
  );
}
