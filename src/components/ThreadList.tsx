import { useEffect, useMemo, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useMail } from "../state/store";
import { avatarColor, displayName, formatListDate, initials } from "../lib/format";
import type { ThreadSummary } from "../types";
import { EmptyArt } from "./EmptyArt";
import { Icon, StarIcon } from "./Icon";

const TITLES: Record<string, string> = {
  unified: "Единый инбокс",
  starred: "Избранное",
  snoozed: "Отложенные",
  sent: "Отправленные",
  drafts: "Черновики",
  archive: "Архив",
  trash: "Корзина",
  spam: "Спам",
  all: "Все письма",
};

function threadSender(thread: ThreadSummary): string {
  if (thread.participants.length === 0) return "Без отправителя";
  if (thread.folderKind === "sent") {
    return `Кому: ${displayName(thread.participants[0])}`;
  }
  if (thread.participants.length === 1) return displayName(thread.participants[0]);
  return `${displayName(thread.participants[0])} +${thread.participants.length - 1}`;
}

function ThreadRow({ thread }: { thread: ThreadSummary }) {
  const selectedId = useMail((s) => s.selectedId);
  const selection = useMail((s) => s.selection);
  const clickThread = useMail((s) => s.clickThread);
  const select = useMail((s) => s.select);
  const toggleStar = useMail((s) => s.toggleStar);
  const toggleRead = useMail((s) => s.toggleRead);
  const archive = useMail((s) => s.archive);
  const openSnooze = useMail((s) => s.openSnooze);
  const active = selectedId === thread.id;
  const inSelection = selection.includes(thread.id);
  const selected = inSelection;

  return (
    <div
      className={`thread-row${thread.unread ? " unread" : ""}${active ? " active" : ""}${
        selected ? " selected" : ""
      }`}
      onClick={(event) =>
        void clickThread(
          thread.id,
          event.shiftKey ? "range" : event.metaKey || event.ctrlKey ? "toggle" : "single",
        )
      }
      onDoubleClick={() => void select(thread.id)}
      role="button"
      tabIndex={-1}
      aria-selected={selected}
    >
      <button
        type="button"
        className={`row-avatar-btn${inSelection ? " checked" : ""}`}
        title={inSelection ? "Снять выделение" : "Выбрать письмо (Shift — диапазон)"}
        onClick={(event) => {
          event.stopPropagation();
          void clickThread(thread.id, event.shiftKey ? "range" : "toggle");
        }}
      >
        <span
          className="row-avatar"
          style={{ background: avatarColor(thread.participants[0]?.email ?? thread.accountColor) }}
        >
          {initials(thread.participants[0]?.name ?? "", thread.participants[0]?.email ?? "?")}
        </span>
        <span className="row-avatar-check">
          <Icon name="check" size={12} />
        </span>
      </button>

      <div className="row-main">
        <div className="row-top">
          <span className="row-sender">{threadSender(thread)}</span>
          {thread.hasAttachments && (
            <Icon name="paperclip" size={11} style={{ color: "var(--text-4)", flex: "none" }} />
          )}
          {thread.folderKind === "archive" && (
            <Icon name="check" size={11} style={{ color: "var(--text-4)", flex: "none" }} />
          )}
          {thread.snoozedUntil > Date.now() && (
            <Icon name="clock" size={11} style={{ color: "var(--accent)", flex: "none" }} />
          )}
          {thread.labels.slice(0, 1).map((label) => (
            <span key={label} className="label-chip">
              {label}
            </span>
          ))}
          <span className="row-time">{formatListDate(thread.lastMessageAt)}</span>
        </div>
        <div className="row-bottom">
          {thread.unread && <span className="unread-dot" />}
          <span className="row-subject">{thread.subject}</span>
          <span className="row-snippet">{thread.snippet}</span>
        </div>
      </div>

      <div className="row-actions" onClick={(e) => e.stopPropagation()}>
        <button
          className={`star-btn${thread.starred ? " on" : ""}`}
          title={thread.starred ? "Убрать из избранного (S)" : "В избранное (S)"}
          onClick={() => void toggleStar(thread.id)}
        >
          <StarIcon filled={thread.starred} size={13} />
        </button>
        <button
          className="icon-btn"
          title={thread.unread ? "Прочитано (U)" : "Непрочитано (U)"}
          onClick={() => void toggleRead(thread.id)}
        >
          <Icon name={thread.unread ? "check" : "inbox"} size={13} />
        </button>
        <button
          className="icon-btn"
          title="Отложить (L)"
          onClick={() => openSnooze([thread.id])}
        >
          <Icon name="clock" size={13} />
        </button>
        <button
          className="icon-btn"
          title="В архив (E)"
          onClick={() => void archive(thread.id)}
        >
          <Icon name="archive" size={13} />
        </button>
      </div>
    </div>
  );
}

export function ThreadList() {
  const threads = useMail((s) => s.threads);
  const view = useMail((s) => s.view);
  const accountId = useMail((s) => s.accountId);
  const accounts = useMail((s) => s.accounts);
  const folders = useMail((s) => s.folders);
  const unreadOnly = useMail((s) => s.unreadOnly);
  const starredOnly = useMail((s) => s.starredOnly);
  const setFilters = useMail((s) => s.setFilters);
  const sync = useMail((s) => s.sync);
  const syncing = useMail((s) => s.syncing);
  const selectedId = useMail((s) => s.selectedId);
  const selection = useMail((s) => s.selection);
  const bulk = useMail((s) => s.bulk);
  const clearSelection = useMail((s) => s.clearSelection);
  const hideArchived = useMail((s) => s.hideArchived);
  const setHideArchived = useMail((s) => s.setHideArchived);

  const scrollRef = useRef<HTMLDivElement>(null);
  const unreadCount = useMemo(() => threads.filter((t) => t.unread).length, [threads]);

  const title = useMemo(() => {
    if (TITLES[view]) {
      if (view === "unified" && accountId) {
        return accounts.find((a) => a.id === accountId)?.name ?? TITLES[view];
      }
      return TITLES[view];
    }
    return folders.find((f) => f.id === view)?.name ?? "Почта";
  }, [view, accountId, accounts, folders]);

  const virtualizer = useVirtualizer({
    count: threads.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 64,
    overscan: 12,
  });

  const selectedIndex = threads.findIndex((t) => t.id === selectedId);

  const inboxLike =
    view === "unified" ||
    view === "starred" ||
    folders.find((f) => f.id === view)?.kind === "inbox";

  useEffect(() => {
    if (selectedIndex >= 0) virtualizer.scrollToIndex(selectedIndex, { align: "auto" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  return (
    <section className="list-pane">
      <header className="list-header">
        <span className="list-title">{title}</span>
        <span className="list-count">{threads.length}</span>
        <div className="list-actions">
          {view === "unified" && (
            <button
              className={`toggle${hideArchived ? " on" : ""}`}
              onClick={() => void setHideArchived(!hideArchived)}
              title={
                hideArchived
                  ? "Показать письма, отмеченные выполненными (в архиве)"
                  : "Скрывать письма, отмеченные выполненными"
              }
            >
              <span className="toggle-track">
                <span className="toggle-knob" />
              </span>
              <span className="toggle-text">Выполненные</span>
            </button>
          )}
          <button
            className="icon-btn"
            title="Синхронизировать (⌘R)"
            onClick={() => void sync()}
          >
            <span className={syncing ? "spin" : ""}>
              <Icon name="refresh" size={15} />
            </span>
          </button>
          <button
            className={`icon-btn${unreadOnly ? " on" : ""}`}
            title="Показать только непрочитанные"
            onClick={() => void setFilters({ unreadOnly: !unreadOnly })}
          >
            <Icon name="filter" size={15} />
          </button>
        </div>
      </header>

      {selection.length > 0 ? (
        <div className="bulk-bar">
          <span className="bulk-count">{selection.length} выбрано</span>
          <div className="bulk-actions">
            <button className="bulk-btn" title="Прочитано (U)" onClick={() => void bulk("read")}>
              <Icon name="check" size={14} />
            </button>
            <button className="bulk-btn" title="Непрочитано" onClick={() => void bulk("unread")}>
              <Icon name="inbox" size={14} />
            </button>
            <button className="bulk-btn" title="В избранное (S)" onClick={() => void bulk("star")}>
              <Icon name="star" size={14} />
            </button>
            <button className="bulk-btn" title="В архив (E)" onClick={() => void bulk("archive")}>
              <Icon name="archive" size={14} />
            </button>
            <button className="bulk-btn danger" title="В корзину" onClick={() => void bulk("trash")}>
              <Icon name="trash" size={14} />
            </button>
          </div>
          <button className="icon-btn" title="Снять выделение (Esc)" onClick={clearSelection}>
            <Icon name="x" size={14} />
          </button>
        </div>
      ) : (
        <div className="filter-bar">
          <button
            className={`chip${!unreadOnly && !starredOnly ? " active" : ""}`}
            onClick={() => void setFilters({ unreadOnly: false, starredOnly: false })}
          >
            Все
          </button>
          <button
            className={`chip${unreadOnly ? " active" : ""}`}
            onClick={() => void setFilters({ unreadOnly: !unreadOnly })}
          >
            Непрочитанные
            {unreadCount > 0 && <span className="chip-count">{unreadCount}</span>}
          </button>
          <button
            className={`chip${starredOnly ? " active" : ""}`}
            onClick={() => void setFilters({ starredOnly: !starredOnly })}
          >
            Избранные
          </button>
          <div className="filter-spacer" />
          <kbd>J K</kbd>
        </div>
      )}

      <div className="thread-scroll" ref={scrollRef}>
        {threads.length === 0 ? (
          inboxLike ? (
            <div className="list-empty">
              <EmptyArt file="empty-inbox.png" className="empty-art" />
              <div className="list-empty-title">Всё разобрано</div>
              <div className="list-empty-sub">Ты молодец. Входящие чистые.</div>
              <div className="list-empty-hint">
                <kbd>⌘R</kbd> проверить новую почту
              </div>
            </div>
          ) : (
            <div className="palette-empty" style={{ paddingTop: 48 }}>
              Здесь пусто.
            </div>
          )
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
            {virtualizer.getVirtualItems().map((item) => {
              const thread = threads[item.index];
              return (
                <div
                  key={thread.id}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    height: item.size,
                    transform: `translateY(${item.start}px)`,
                  }}
                >
                  <ThreadRow thread={thread} />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
