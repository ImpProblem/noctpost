import { useMail } from "../state/store";
import { APP_VERSION } from "../lib/app-info";
import { Icon, LogoMark } from "./Icon";

export function Rail() {
  const unreadTotal = useMail((s) =>
    s.folders.filter((f) => f.kind === "inbox").reduce((sum, f) => sum + f.unread, 0),
  );
  const pushToast = useMail((s) => s.pushToast);
  const openSettings = useMail((s) => s.openSettings);
  const sync = useMail((s) => s.sync);
  const syncing = useMail((s) => s.syncing);

  const soon = (label: string) => () => pushToast(`${label} — в следующей сборке`);

  return (
    <nav className="rail" aria-label="Основная навигация">
      <button className="rail-btn active" data-tip="Почта (⌘1)">
        <Icon name="inbox" size={19} />
        {unreadTotal > 0 && <span className="rail-badge">{unreadTotal > 99 ? "99" : unreadTotal}</span>}
      </button>
      <button className="rail-btn" data-tip="Контакты" onClick={soon("Контакты")}>
        <Icon name="users" size={18} />
      </button>

      <div className="rail-spacer" />

      <button
        className="rail-btn"
        data-tip={syncing ? "Синхронизация…" : "Обновить почту (⌘R)"}
        onClick={() => void sync()}
        disabled={syncing}
      >
        <span className={syncing ? "spin" : ""}>
          <Icon name="refresh" size={17} />
        </span>
      </button>
      <div className="rail-sep" />
      <button className="rail-btn" data-tip="Настройки" onClick={openSettings}>
        <Icon name="settings" size={18} />
      </button>
      <div className="rail-logo" data-tip={`noctpost ${APP_VERSION}`}>
        <LogoMark size={22} />
      </div>
    </nav>
  );
}
