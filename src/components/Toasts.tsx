import { useMail } from "../state/store";

export function Toasts() {
  const toasts = useMail((s) => s.toasts);
  if (toasts.length === 0) return null;
  return (
    <div className="toast-layer" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div className="toast" key={toast.id}>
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
      ))}
    </div>
  );
}
