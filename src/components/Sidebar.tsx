import { useMail } from "../state/store";
import { Icon, type IconName } from "./Icon";

export function Sidebar() {
  const accounts = useMail((s) => s.accounts);
  const folders = useMail((s) => s.folders);
  const threads = useMail((s) => s.threads);
  const view = useMail((s) => s.view);
  const accountId = useMail((s) => s.accountId);
  const setView = useMail((s) => s.setView);
  const pushToast = useMail((s) => s.pushToast);

  const scoped = accountId ? accounts.filter((a) => a.id === accountId) : accounts;
  const accountIds = new Set(scoped.map((a) => a.id));

  const inboxUnread = folders
    .filter((f) => f.kind === "inbox" && accountIds.has(f.accountId))
    .reduce((sum, f) => sum + f.unread, 0);

  const starredCount = threads.filter((t) => t.starred).length;

  const unreadInView = (kind: string) =>
    folders
      .filter((f) => f.kind === kind && accountIds.has(f.accountId))
      .reduce((sum, f) => sum + f.unread, 0);

  const Item = ({
    id,
    icon,
    label,
    count,
    badge,
  }: {
    id: string;
    icon: IconName;
    label: string;
    count?: number;
    badge?: number;
  }) => {
    const active = view === id && !accountId;
    return (
      <button
        className={`side-item${active ? " active" : ""}${(badge ?? 0) > 0 ? " unread" : ""}`}
        onClick={() => void setView(id)}
      >
        <Icon name={icon} size={15} className="side-icon" />
        <span>{label}</span>
        {badge ? <span className="side-count">{badge}</span> : count ? <span className="side-count">{count}</span> : null}
      </button>
    );
  };

  return (
    <aside className="sidebar">
      <div className="side-scroll">
        <div className="side-section">
          <div className="side-label">
            <span>Почта</span>
          </div>
          <Item id="unified" icon="inbox" label="Единый инбокс" badge={inboxUnread} />
          <Item id="starred" icon="star" label="Избранное" count={starredCount} />
          <Item id="drafts" icon="file" label="Черновики" badge={unreadInView("drafts")} />
          <Item id="sent" icon="send" label="Отправленные" />
          <Item id="archive" icon="archive" label="Архив" />
          <Item id="trash" icon="trash" label="Корзина" />
        </div>

        <div className="side-label">
          <span>Аккаунты</span>
          <button
            className="icon-btn"
            style={{ width: 20, height: 20 }}
            title="Добавить аккаунт"
            onClick={() => pushToast("Подключение аккаунтов — следующий шаг")}
          >
            <Icon name="plus" size={13} />
          </button>
        </div>

        {accounts.map((account) => {
          const own = folders.filter(
            (f) => f.accountId === account.id && (f.kind === "inbox" || f.kind === "custom"),
          );
          const isCurrentAccount = accountId === account.id && view === "unified";
          return (
            <div key={account.id} className="side-section">
              <button
                className={`side-account${isCurrentAccount ? " active" : ""}`}
                style={{
                  width: "100%",
                  background: isCurrentAccount ? "var(--active)" : "transparent",
                  borderRadius: 7,
                }}
                onClick={() => void setView("unified", account.id)}
                title={account.email}
              >
                <span className="side-account-dot" style={{ background: account.color }} />
                <span className="side-account-text">
                  <span className="side-account-name">{account.name}</span>
                  <div className="side-account-email">{account.email}</div>
                </span>
              </button>
              {own.map((folder) => (
                <button
                  key={folder.id}
                  className={`side-item${view === folder.id ? " active" : ""}${
                    folder.unread > 0 ? " unread" : ""
                  }`}
                  onClick={() => void setView(folder.id)}
                  style={{ paddingLeft: 26 }}
                >
                  <Icon
                    name={folder.kind === "inbox" ? "inbox" : "file"}
                    size={14}
                    className="side-icon"
                  />
                  <span>{folder.name}</span>
                  {folder.unread > 0 && <span className="side-count">{folder.unread}</span>}
                </button>
              ))}
            </div>
          );
        })}
      </div>

      <div className="side-footer">
        <button className="side-add" onClick={() => pushToast("Подключение аккаунтов — следующий шаг")}>
          <Icon name="plus" size={14} />
          Добавить аккаунт
        </button>
      </div>
    </aside>
  );
}
