import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { api, isTauri } from "../lib/api";
import { threadArchived, useMail } from "../state/store";
import type { Attachment } from "../types";
import {
  avatarColor,
  displayName,
  formatFullDate,
  formatSize,
  initials,
  participantLine,
} from "../lib/format";
import { Icon, StarIcon } from "./Icon";
import { LazyMessageBody } from "./LazyMessageBody";
import { openExternal } from "../lib/open";

export function Reader() {
  const detail = useMail((s) => s.detail);
  const loading = useMail((s) => s.detailLoading);
  const accounts = useMail((s) => s.accounts);
  const pushToast = useMail((s) => s.pushToast);
  const archive = useMail((s) => s.archive);
  const unarchive = useMail((s) => s.unarchive);
  const toggleStar = useMail((s) => s.toggleStar);
  const toggleRead = useMail((s) => s.toggleRead);
  const step = useMail((s) => s.step);
  const openSnooze = useMail((s) => s.openSnooze);
  const openComposer = useMail((s) => s.openComposer);
  const openContextMenu = useMail((s) => s.openContextMenu);
  const trash = useMail((s) => s.trash);
  const selectedId = useMail((s) => s.selectedId);
  const openTabs = useMail((s) => s.openTabs);
  const tabTitles = useMail((s) => s.tabTitles);
  const openTab = useMail((s) => s.openTab);
  const closeTab = useMail((s) => s.closeTab);
  const select = useMail((s) => s.select);

  if (!detail) {
    return (
      <section className="reader-pane">
        <div className="reader-empty">
          <div className="empty-card">
            <div className="empty-icon">
              <Icon name="inbox" size={20} />
            </div>
            <div className="empty-title">{loading ? "Загружаем письмо…" : "Выберите письмо"}</div>
            <div className="empty-hint">
              <kbd>J</kbd> <kbd>K</kbd> — листать,
              <br />
              <kbd>⌘K</kbd> — поиск и команды
            </div>
          </div>
        </div>
      </section>
    );
  }

  const { thread, messages } = detail;
  const archived = threadArchived(thread);
  const account = accounts.find((a) => a.id === thread.accountId);
  const people = messages.flatMap((m) => [
    m.from,
    ...m.to.filter((person) => person.email.trim()),
  ]);
  const latest = messages[messages.length - 1];

  const openThreadMenu = (x: number, y: number) => {
    openContextMenu(x, y, [
      { label: "Ответить", icon: "reply", hint: "R", run: () => openComposer("reply", thread.id) },
      { label: "Ответить всем", icon: "reply-all", run: () => openComposer("replyAll", thread.id) },
      { label: "Переслать", icon: "forward", run: () => openComposer("forward", thread.id) },
      { separator: true },
      {
        label: thread.starred ? "Убрать из избранного" : "В избранное",
        icon: "star",
        hint: "S",
        run: () => void toggleStar(thread.id),
      },
      {
        label: thread.unread ? "Прочитано" : "Непрочитано",
        icon: "check",
        hint: "U",
        run: () => void toggleRead(thread.id),
      },
      { label: "Отложить", icon: "clock", hint: "L", run: () => openSnooze([thread.id]) },
      { separator: true },
      archived
        ? {
            label: "Вернуть в инбокс",
            icon: "inbox",
            hint: "E",
            run: () => void unarchive(thread.id),
          }
        : {
            label: "В архив",
            icon: "archive",
            hint: "E",
            run: () => void archive(thread.id),
          },
      { label: "В корзину", icon: "trash", danger: true, run: () => void trash(thread.id) },
    ]);
  };

  const saveAttachment = async (attachment: Attachment) => {
    if (!isTauri) {
      pushToast("Сохранение вложений доступно в приложении");
      return;
    }
    try {
      const path = await saveDialog({ defaultPath: attachment.filename });
      if (!path) return;
      await api.saveAttachment(attachment.id, path);
      pushToast("Вложение сохранено");
    } catch (error) {
      pushToast(String(error));
    }
  };

  const recipientEmails = (list: typeof messages[number]["to"], max = 3) => {
    const emails = list.map((person) => person.email.trim()).filter(Boolean);
    if (emails.length === 0) return "";
    if (emails.length <= max) return emails.join(", ");
    return `${emails.slice(0, max).join(", ")} +${emails.length - max}`;
  };

  return (
    <section className="reader-pane">
      <div className="reader-toolbar" data-tauri-drag-region>
        <div className="reader-toolbar-main" data-tauri-drag-region>
        <button
          className="action primary"
          data-tip="Ответить (R)"
          onClick={() => openComposer("reply", thread.id)}
        >
          <Icon name="reply" size={15} />
          Ответить
          <kbd>R</kbd>
        </button>
        <button
          className="action"
          data-tip="Ответить всем (A)"
          onClick={() => openComposer("replyAll", thread.id)}
        >
          <Icon name="reply-all" size={15} />
          <kbd>A</kbd>
        </button>
        <button
          className="action"
          data-tip="Переслать (F)"
          onClick={() => openComposer("forward", thread.id)}
        >
          <Icon name="forward" size={15} />
        </button>
        </div>

        <div className="reader-toolbar-actions" data-tauri-drag-region>
        <button
          className={`action icon-only has-key${thread.starred ? " primary" : ""}`}
          data-tip="В избранное (S)"
          onClick={() => void toggleStar(thread.id)}
        >
          <StarIcon filled={thread.starred} size={15} />
          <kbd className="action-key">S</kbd>
        </button>
        <button
          className="action icon-only has-key"
          data-tip={archived ? "Вернуть в инбокс (E)" : "В архив (E)"}
          onClick={() => void (archived ? unarchive(thread.id) : archive(thread.id))}
        >
          <Icon name={archived ? "inbox" : "archive"} size={15} />
          <kbd className="action-key">E</kbd>
        </button>
        <button
          className="action icon-only has-key"
          data-tip="Отложить (L)"
          onClick={() => openSnooze([thread.id])}
        >
          <Icon name="clock" size={15} />
          <kbd className="action-key">L</kbd>
        </button>
        <button
          className="action icon-only"
          data-tip="В корзину"
          onClick={() => void trash(thread.id)}
        >
          <Icon name="trash" size={15} />
        </button>
        <button
          className="action icon-only"
          data-tip="Ещё"
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            openThreadMenu(rect.right - 236, rect.bottom + 4);
          }}
        >
          <Icon name="more" size={15} />
        </button>
        </div>
      </div>

      {openTabs.length > 0 && (
        <div className="reader-tabs" role="tablist" aria-label="Открытые письма">
          {openTabs.map((id) => (
            <div
              key={id}
              className={`reader-tab${selectedId === id ? " active" : ""}`}
              role="tab"
              aria-selected={selectedId === id}
              tabIndex={0}
              title={tabTitles[id] ?? "Письмо"}
              onClick={() => void select(id)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  void select(id);
                }
              }}
            >
              <span className="reader-tab-title">{tabTitles[id] ?? "Письмо"}</span>
              <span
                className="reader-tab-close"
                role="button"
                aria-label="Закрыть вкладку"
                data-tip="Закрыть вкладку (⌘W)"
                onClick={(event) => {
                  event.stopPropagation();
                  void closeTab(id);
                }}
              >
                <Icon name="x" size={10} />
              </span>
            </div>
          ))}
          <button
            className="reader-tab-new"
            data-tip="Новая вкладка (⌘T)"
            aria-label="Новая вкладка"
            onClick={() => void openTab()}
          >
            <Icon name="plus" size={13} />
          </button>
        </div>
      )}

      <div className="reader-scroll">
        <div className="reader-doc">
          <div className="reader-head">
            <h1 className="subject">{thread.subject}</h1>
            <div className="reader-meta">
              {account && (
                <span
                  className="account-chip"
                  data-tip={`Почта: ${account.name} · ${account.email}`}
                >
                  <span className="d" style={{ background: account.color }} />
                  {account.name}
                </span>
              )}
              <span>{participantLine(people)}</span>
              <span className="sep-dot" />
              <span>
                {thread.messageCount}{" "}
                {thread.messageCount === 1 ? "письмо" : thread.messageCount < 5 ? "письма" : "писем"}
              </span>
              {thread.labels.map((label) => (
                <span key={label} className="label-chip">
                  {label}
                </span>
              ))}
              <span className="sep-dot" />
              <span>{formatFullDate(latest?.date ?? thread.lastMessageAt)}</span>
            </div>
          </div>

          {messages.map((message, index) => (
            <article
              className="msg"
              key={message.id}
              onContextMenu={(event) => {
                event.preventDefault();
                openThreadMenu(event.clientX, event.clientY);
              }}
            >
              <div className="msg-head">
                <div
                  className="msg-avatar"
                  style={{ background: avatarColor(message.from.email) }}
                >
                  {initials(message.from.name, message.from.email)}
                </div>
                <div className="msg-who">
                  <button
                    type="button"
                    className="msg-sender-btn"
                    data-tip="Написать, скопировать адрес или открыть домен"
                    onClick={(event) => {
                      event.stopPropagation();
                      const email = message.from.email.trim();
                      const domain = email.split("@")[1] ?? "";
                      openContextMenu(event.clientX, event.clientY, [
                        {
                          label: "Написать письмо",
                          icon: "reply",
                          run: () => void openComposer("new", undefined, { to: email, skipSavedDraft: true }),
                        },
                        {
                          label: "Скопировать адрес",
                          icon: "copy",
                          run: () => {
                            void navigator.clipboard
                              .writeText(email)
                              .then(() => pushToast("Адрес скопирован"))
                              .catch(() => pushToast("Не удалось скопировать"));
                          },
                        },
                        ...(domain
                          ? [
                              {
                                label: `Открыть ${domain}`,
                                icon: "external" as const,
                                run: () => void openExternal(`https://${domain}`),
                              },
                            ]
                          : []),
                      ]);
                    }}
                  >
                    <span className="msg-name">{displayName(message.from)}</span>
                    <span className="msg-email">{message.from.email}</span>
                  </button>
                  <div className="msg-recipients">
                    {message.to.length > 0 && recipientEmails(message.to) && (
                      <>
                        кому:{" "}
                        <span className="msg-emails">{recipientEmails(message.to)}</span>
                      </>
                    )}
                    {message.cc.length > 0 && recipientEmails(message.cc) && (
                      <>
                        {" "}· копия:{" "}
                        <span className="msg-emails">{recipientEmails(message.cc)}</span>
                      </>
                    )}
                  </div>
                </div>
                <span className="msg-time">{formatFullDate(message.date)}</span>
              </div>

              <LazyMessageBody message={message} eager={index === 0} />

              {message.attachments.length > 0 ? (
                <div className="msg-attachments">
                  {message.attachments.map((attachment) => (
                    <button
                      key={attachment.id}
                      className="msg-attachment"
                      data-tip="Сохранить вложение"
                      onClick={() => void saveAttachment(attachment)}
                    >
                      <Icon name="paperclip" size={14} />
                      <span className="att-name">{attachment.filename}</span>
                      <span className="att-size">{formatSize(attachment.size)}</span>
                    </button>
                  ))}
                </div>
              ) : (
                message.hasAttachments && (
                  <div className="msg-attachment">
                    <Icon name="paperclip" size={14} />
                    Вложение
                  </div>
                )
              )}
            </article>
          ))}
        </div>
      </div>

      <footer className="reader-footer">
        <button
          className="action primary"
          onClick={() => openComposer("reply", thread.id)}
        >
          <Icon name="reply" size={14} />
          Ответить
          <kbd>R</kbd>
        </button>
        <div className="reader-footer-nav">
          <button className="action" onClick={() => step(-1)}>
            <Icon name="chevron-down" size={14} style={{ transform: "rotate(90deg)" }} />
            Предыдущее
            <kbd>K</kbd>
          </button>
          <button className="action" onClick={() => step(1)}>
            Следующее
            <kbd>J</kbd>
            <Icon name="chevron-right" size={14} />
          </button>
        </div>
      </footer>
    </section>
  );
}
