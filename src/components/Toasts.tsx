import { useMail } from "../state/store";

export function Toasts() {
  const toasts = useMail((s) => s.toasts);
  if (toasts.length === 0) return null;
  return (
    <div className="toast-layer" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div className="toast" key={toast.id}>
          <span className="sync-dot" style={{ background: "var(--accent)" }} />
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
