import { useState } from "react";
import { useMail } from "../state/store";
import { DoneToggle } from "./DoneToggle";
import { Icon, type IconName } from "./Icon";

const GLOBAL_VIEWS: Array<{ view: string; label: string; icon: IconName }> = [
  { view: "unified", label: "Единый инбокс", icon: "inbox" },
  { view: "snoozed", label: "Отложенные", icon: "clock" },
  { view: "starred", label: "Избранное", icon: "star" },
  { view: "drafts", label: "Черновики", icon: "file" },
  { view: "sent", label: "Отправленные", icon: "send" },
  { view: "archive", label: "Архив", icon: "archive" },
  { view: "trash", label: "Корзина", icon: "trash" },
];

const ACCOUNT_VIEWS: Array<{ view: string; label: string; icon: IconName }> = [
  { view: "unified", label: "Входящие", icon: "inbox" },
  { view: "snoozed", label: "Отложенные", icon: "clock" },
  { view: "starred", label: "Избранные", icon: "star" },
  { view: "drafts", label: "Черновики", icon: "file" },
  { view: "sent", label: "Отправленные", icon: "send" },
  { view: "spam", label: "Спам", icon: "alert" },
  { view: "archive", label: "Архив", icon: "archive" },
  { view: "trash", label: "Корзина", icon: "trash" },
];

export function Sidebar() {
  const accounts = useMail((s) => s.accounts);
  const folders = useMail((s) => s.folders);
  const accountViews = useMail((s) => s.accountViews);
  const snoozedCount = useMail((s) => s.snoozedCount);
  const view = useMail((s) => s.view);
  const accountId = useMail((s) => s.accountId);
  const setView = useMail((s) => s.setView);
  const setAddOpen = useMail((s) => s.setAddOpen);
  const setPaletteOpen = useMail((s) => s.setPaletteOpen);
  const openContextMenu = useMail((s) => s.openContextMenu);
  const openSettings = useMail((s) => s.openSettings);
  const syncAccount = useMail((s) => s.syncAccount);
  const collapsed = useMail((s) => s.sidebarCollapsed);
  const toggleSidebar = useMail((s) => s.toggleSidebar);

  /** Accounts start collapsed; the chevron reveals their folders. */
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const inboxUnread = (account?: string) =>
    folders
      .filter((f) => f.kind === "inbox" && (!account || f.accountId === account))
      .reduce((sum, f) => sum + f.unread, 0);

  const viewUnread = (account: string, name: string) =>
    accountViews.find((v) => v.accountId === account && v.view === name)?.unread ?? 0;

  const globalBadge = (name: string): number => {
    if (name === "unified") return inboxUnread();
    if (name === "snoozed") return snoozedCount;
    if (name === "starred") {
      return accountViews.filter((v) => v.view === "starred").reduce((s, v) => s + v.total, 0);
    }
    if (name === "drafts") {
      return accountViews.filter((v) => v.view === "drafts").reduce((s, v) => s + v.unread, 0);
    }
    return 0;
  };

  return (
    <aside className={`sidebar${collapsed ? " collapsed" : ""}`}>
      {collapsed ? (
        <>
          <div className="collapsed-top">
            <button className="icon-btn" data-tip="Развернуть сайдбар" onClick={toggleSidebar}>
              <Icon name="panel" size={16} />
            </button>
          </div>
          <div className="collapsed-nav">
            {GLOBAL_VIEWS.map((item) => {
              const badge = globalBadge(item.view);
              const active = view === item.view && !accountId;
              return (
                <button
                  key={item.view}
                  className={`collapsed-item${active ? " active" : ""}`}
                  data-tip={item.label}
                  onClick={() => void setView(item.view)}
                >
                  <Icon name={item.icon} size={16} />
                  {badge > 0 && <span className="collapsed-dot" />}
                </button>
              );
            })}
          </div>
          <div className="collapsed-sep" />
          <div className="collapsed-accounts">
            {accounts.map((account) => (
              <button
                key={account.id}
                className="collapsed-account"
                style={{ background: account.color }}
                data-tip={`${account.name} · ${account.email}`}
                onClick={() => void setView("unified", account.id)}
              >
                {account.name.slice(0, 1).toUpperCase()}
              </button>
            ))}
          </div>
          <div className="rail-spacer" />
          <button
            className="collapsed-item"
            data-tip="Добавить аккаунт"
            onClick={() => setAddOpen(true)}
          >
            <Icon name="plus" size={16} />
          </button>
        </>
      ) : (
        <>
          <div className="side-search-row">
            <div className="side-search-line">
              <button
                className="side-search"
                onClick={() => setPaletteOpen(true)}
                data-tip="Поиск и команды (⌘K)"
              >
                <Icon name="search" size={14} />
                <span>Поиск</span>
                <kbd>⌘K</kbd>
              </button>
              <button className="icon-btn side-collapse" data-tip="Свернуть сайдбар" onClick={toggleSidebar}>
                <Icon name="panel" size={15} />
              </button>
            </div>
            <div className="side-toggle-row">
              <DoneToggle />
            </div>
          </div>

          <div className="side-scroll">
        <div className="side-section">
          <div className="side-label">
            <span>Почта</span>
          </div>
          {GLOBAL_VIEWS.map((item) => {
            const badge = globalBadge(item.view);
            const active = view === item.view && !accountId;
            return (
              <button
                key={item.view}
                className={`side-item${active ? " active" : ""}${badge > 0 ? " unread" : ""}`}
                onClick={() => void setView(item.view)}
              >
                <Icon name={item.icon} size={15} className="side-icon" />
                <span>{item.label}</span>
                {badge > 0 && <span className="side-count">{badge}</span>}
              </button>
            );
          })}
        </div>

        <div className="side-label">
          <span>Аккаунты</span>
          <button
            className="icon-btn"
            style={{ width: 20, height: 20 }}
            data-tip="Добавить аккаунт"
            onClick={() => setAddOpen(true)}
          >
            <Icon name="plus" size={13} />
          </button>
        </div>

        {accounts.map((account) => {
          const open = expanded.has(account.id);
          const active = accountId === account.id;
          return (
            <div key={account.id} className="side-account-block">
              <div
                className={`side-account-row${active ? " active" : ""}`}
                onContextMenu={(event) => {
                  event.preventDefault();
                  openContextMenu(event.clientX, event.clientY, [
                    {
                      label: "Синхронизировать аккаунт",
                      icon: "refresh",
                      run: () => void syncAccount(account.id),
                    },
                    { label: "Настройки", icon: "settings", run: openSettings },
                  ]);
                }}
              >
                <button
                  className="side-account-main"
                  onClick={() => void setView("unified", account.id)}
                  data-tip={`Открыть ${account.name}`}
                >
                  <span className="side-account-dot" style={{ background: account.color }} />
                  <span className="side-account-text">
                    <span className="side-account-name">{account.name}</span>
                    <span className="side-account-email">{account.email}</span>
                  </span>
                </button>
                <button
                  className={`side-chevron${open ? " open" : ""}`}
                  onClick={() => toggle(account.id)}
                  data-tip={open ? "Свернуть папки" : "Показать папки"}
                  aria-expanded={open}
                >
                  <Icon name="chevron-right" size={13} />
                </button>
              </div>

              {open && (
                <div className="side-folders">
                  {ACCOUNT_VIEWS.map((item) => {
                    const badge =
                      item.view === "unified"
                        ? inboxUnread(account.id)
                        : viewUnread(account.id, item.view);
                    const itemActive = view === item.view && accountId === account.id;
                    return (
                      <button
                        key={item.view}
                        className={`side-item${itemActive ? " active" : ""}${
                          badge > 0 ? " unread" : ""
                        }`}
                        onClick={() => void setView(item.view, account.id)}
                      >
                        <Icon name={item.icon} size={14} className="side-icon" />
                        <span>{item.label}</span>
                        {badge > 0 && <span className="side-count">{badge}</span>}
                      </button>
                    );
                  })}

                  {folders
                    .filter((f) => f.accountId === account.id && f.kind === "custom")
                    .map((folder) => (
                      <button
                        key={folder.id}
                        className={`side-item${view === folder.id ? " active" : ""}${
                          folder.unread > 0 ? " unread" : ""
                        }`}
                        onClick={() => void setView(folder.id)}
                      >
                        <Icon name="file" size={14} className="side-icon" />
                        <span>{folder.name}</span>
                        {folder.unread > 0 && <span className="side-count">{folder.unread}</span>}
                      </button>
                    ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="side-footer">
        <button className="side-add" onClick={() => setAddOpen(true)}>
          <Icon name="plus" size={14} />
          Добавить аккаунт
        </button>
      </div>
        </>
      )}
    </aside>
  );
}
