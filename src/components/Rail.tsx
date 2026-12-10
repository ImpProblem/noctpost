import { useMail } from "../state/store";
import { Icon, LogoMark } from "./Icon";

export function Rail() {
  const unreadTotal = useMail((s) =>
    s.folders.filter((f) => f.kind === "inbox").reduce((sum, f) => sum + f.unread, 0),
  );
  const pushToast = useMail((s) => s.pushToast);
  const sync = useMail((s) => s.sync);
  const syncing = useMail((s) => s.syncing);

  const soon = (label: string) => () => pushToast(`${label} — в следующей сборке`);

  return (
    <nav className="rail" aria-label="Основная навигация">
      <button className="rail-btn active" title="Почта (⌘1)">
        <Icon name="inbox" size={19} />
        {unreadTotal > 0 && <span className="rail-badge">{unreadTotal > 99 ? "99" : unreadTotal}</span>}
      </button>
      <button className="rail-btn" title="Контакты" onClick={soon("Контакты")}>
        <Icon name="users" size={18} />
      </button>

      <div className="rail-spacer" />

      <button
        className="rail-btn"
        title={syncing ? "Синхронизация…" : "Синхронизировано · проверить почту"}
        onClick={() => void sync()}
        disabled={syncing}
      >
        {syncing ? (
          <span className="spin">
            <Icon name="refresh" size={16} />
          </span>
        ) : (
          <span className="sync-dot" />
        )}
      </button>
      <div className="rail-sep" />
      <button className="rail-btn" title="Настройки" onClick={soon("Настройки")}>
        <Icon name="settings" size={18} />
      </button>
      <div className="rail-logo" title="noctpost">
        <LogoMark size={22} />
      </div>
    </nav>
  );
}
