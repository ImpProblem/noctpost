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
        </div>
      ))}
    </div>
  );
}
