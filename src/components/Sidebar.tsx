import { useState } from "react";
import { APP_VERSION } from "../lib/app-info";
import { useMail } from "../state/store";
import type { PersonSuggestion } from "../types";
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

export function contactInitial(person: PersonSuggestion): string {
  const source = person.name.trim() || person.email;
  return source.slice(0, 1).toUpperCase();
}

/** Stable colour per address, so avatars don't shuffle between renders. */
export function contactColor(email: string): string {
  let hash = 0;
  for (let index = 0; index < email.length; index += 1) {
    hash = (hash * 31 + email.charCodeAt(index)) | 0;
  }
  return `hsl(${Math.abs(hash) % 360} 36% 38%)`;
}

function UpdateChip() {
  const status = useMail((s) => s.updateStatus);
  const progress = useMail((s) => s.updateProgress);
  const version = useMail((s) => s.updateVersion);

  const onClick = () => {
    const state = useMail.getState();
    if (state.updateStatus === "ready") {
      // Second click is the confirmation: the update is already on disk.
      void state.installUpdate();
      return;
    }
    if (state.updateStatus === "available") {
      void state.downloadUpdate();
      return;
    }
    if (state.updateStatus === "idle" || state.updateStatus === "error") {
      void (async () => {
        await useMail.getState().checkUpdate();
        if (useMail.getState().updateStatus === "available") {
          await useMail.getState().downloadUpdate();
        }
      })();
    }
  };

  let label = APP_VERSION;
  let hint = `noctpost ${APP_VERSION} — проверить обновления`;
  if (status === "checking") {
    label = "…";
    hint = "Проверяем обновления…";
  } else if (status === "downloading") {
    label = progress === null ? "↓" : `${progress}%`;
    hint = `Скачиваем ${version ?? "обновление"}…`;
  } else if (status === "ready") {
    label = "Установить";
    hint = `Скачано ${version ?? "обновление"} — нажмите, чтобы установить`;
  } else if (status === "installing") {
    label = "…";
    hint = "Устанавливаем обновление…";
  } else if (status === "available") {
    hint = `Доступна версия ${version} — нажмите, чтобы скачать`;
  } else if (status === "error") {
    hint = "Не удалось проверить обновления — нажмите, чтобы повторить";
  }

  return (
    <button
      className={`version-chip${status === "available" ? " has-update" : ""}${
        status === "ready" ? " ready" : ""
      }`}
      data-tip={hint}
      aria-label={hint}
      onClick={onClick}
      disabled={status === "checking" || status === "downloading" || status === "installing"}
    >
      {(status === "checking" || status === "downloading" || status === "installing") && (
        <span className="chip-loader" aria-hidden="true" />
      )}
      {status !== "checking" && status !== "installing" && <span>{label}</span>}
    </button>
  );
}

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
  const sync = useMail((s) => s.sync);
  const syncing = useMail((s) => s.syncing);
  const collapsed = useMail((s) => s.sidebarCollapsed);
  const toggleSidebar = useMail((s) => s.toggleSidebar);
  const tab = useMail((s) => s.workspaceTab);
  const setTab = useMail((s) => s.setWorkspaceTab);
  const contacts = useMail((s) => s.contacts);
  const contactsLoading = useMail((s) => s.contactsLoading);
  const contactQuery = useMail((s) => s.contactQuery);
  const contactEmail = useMail((s) => s.contactEmail);
  const loadContacts = useMail((s) => s.loadContacts);
  const selectContact = useMail((s) => s.selectContact);
  const updateStatus = useMail((s) => s.updateStatus);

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

  const unreadTotal = inboxUnread();

  if (collapsed) {
    return (
      <aside className="sidebar collapsed">
        <div className="collapsed-top">
          <button className="icon-btn" data-tip="Развернуть сайдбар" onClick={toggleSidebar}>
            <Icon name="panel" size={16} />
          </button>
        </div>

        <div className="collapsed-tabs">
          <button
            className={`collapsed-item${tab === "mail" ? " active" : ""}`}
            data-tip="Почта"
            onClick={() => setTab("mail")}
          >
            <Icon name="inbox" size={16} />
            {unreadTotal > 0 && <span className="collapsed-dot" />}
          </button>
          <button
            className={`collapsed-item${tab === "contacts" ? " active" : ""}`}
            data-tip="Контакты"
            onClick={() => setTab("contacts")}
          >
            <Icon name="users" size={16} />
          </button>
        </div>

        <div className="collapsed-sep" />

        {tab === "mail" ? (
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
        ) : (
          <div className="collapsed-accounts">
            {contacts.slice(0, 6).map((person) => (
              <button
                key={person.email}
                className={`collapsed-account${contactEmail === person.email ? " active" : ""}`}
                style={{ background: contactColor(person.email) }}
                data-tip={person.name || person.email}
                onClick={() => selectContact(person.email)}
              >
                {contactInitial(person)}
              </button>
            ))}
          </div>
        )}

        <div className="side-spacer" />

        <button
          className="collapsed-item"
          data-tip={syncing ? "Синхронизация…" : "Обновить почту (⌘R)"}
          onClick={() => void sync()}
          disabled={syncing}
        >
          <span className={syncing ? "spin" : ""}>
            <Icon name="refresh" size={16} />
          </span>
        </button>
        <div className="collapsed-version">
          <UpdateChip />
        </div>
        <button className="collapsed-item" data-tip="Настройки" onClick={openSettings}>
          <Icon name="settings" size={16} />
        </button>
      </aside>
    );
  }

  return (
    <aside className="sidebar">
      <div className="side-top">
        <div className="side-tabs" data-tauri-drag-region>
          <button
            className={`side-tab${tab === "mail" ? " active" : ""}`}
            onClick={() => setTab("mail")}
          >
            Почта
            {unreadTotal > 0 && <span className="side-tab-count">{unreadTotal}</span>}
          </button>
          <button
            className={`side-tab${tab === "contacts" ? " active" : ""}`}
            onClick={() => setTab("contacts")}
          >
            Контакты
          </button>
        </div>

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
            <button
              className="icon-btn side-collapse"
              data-tip="Свернуть сайдбар"
              onClick={toggleSidebar}
            >
              <Icon name="panel" size={15} />
            </button>
          </div>

          <div className={`side-actions${updateStatus === "ready" ? " compact" : ""}`}>
            <UpdateChip />
            <button
              className="side-action"
              data-tip={syncing ? "Синхронизация…" : "Обновить почту (⌘R)"}
              onClick={() => void sync()}
              disabled={syncing}
            >
              <span className={syncing ? "spin" : ""}>
                <Icon name="refresh" size={12} />
              </span>
              <span>Обновить</span>
            </button>
          </div>
          {tab === "mail" && (
            <div className="side-toggle-row">
              <DoneToggle />
            </div>
          )}
        </div>
      </div>

      {tab === "mail" ? (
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
      ) : (
        <div className="side-contacts">
          <div className="side-contact-filter">
            <Icon name="search" size={13} />
            <input
              value={contactQuery}
              placeholder="Фильтр по имени или адресу"
              onChange={(event) => void loadContacts(event.target.value)}
            />
          </div>

          <div className="side-scroll">
            {contacts.map((person) => (
              <button
                key={person.email}
                className={`contact-row${contactEmail === person.email ? " active" : ""}`}
                onClick={() => selectContact(person.email)}
              >
                <span className="contact-avatar" style={{ background: contactColor(person.email) }}>
                  {contactInitial(person)}
                </span>
                <span className="contact-text">
                  <span className="contact-name">{person.name || person.email}</span>
                  <span className="contact-email">{person.email}</span>
                </span>
                {person.sent + person.received > 0 && (
                  <span className="contact-count">{person.sent + person.received}</span>
                )}
              </button>
            ))}
            {!contactsLoading && contacts.length === 0 && (
              <div className="side-empty">Контактов пока нет — они появятся после переписки.</div>
            )}
          </div>
        </div>
      )}

      <div className="side-footer">
        <button className="side-item" data-tip="Настройки" onClick={openSettings}>
          <Icon name="settings" size={15} className="side-icon" />
          <span>Настройки</span>
        </button>
      </div>
    </aside>
  );
}
