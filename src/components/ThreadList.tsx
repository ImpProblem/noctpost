import { useEffect, useMemo, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useMail } from "../state/store";
import { avatarColor, displayName, formatListDate, initials } from "../lib/format";
import type { ThreadSummary } from "../types";
import { Icon, StarIcon } from "./Icon";

const TITLES: Record<string, string> = {
  unified: "Единый инбокс",
  starred: "Избранное",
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
  const select = useMail((s) => s.select);
  const toggleStar = useMail((s) => s.toggleStar);
  const toggleRead = useMail((s) => s.toggleRead);
  const archive = useMail((s) => s.archive);
  const active = selectedId === thread.id;

  return (
    <div
      className={`thread-row${thread.unread ? " unread" : ""}${active ? " active" : ""}`}
      onClick={() => void select(thread.id)}
      role="button"
      tabIndex={-1}
      aria-selected={active}
    >
      <div
        className="row-avatar"
        style={{ background: avatarColor(thread.participants[0]?.email ?? thread.accountColor) }}
      >
        {initials(
          thread.participants[0]?.name ?? "",
          thread.participants[0]?.email ?? "?",
        )}
      </div>

      <div className="row-main">
        <div className="row-top">
          <span className="row-sender">{threadSender(thread)}</span>
          {thread.hasAttachments && (
            <Icon name="paperclip" size={11} style={{ color: "var(--text-4)", flex: "none" }} />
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
  const reload = useMail((s) => s.reload);
  const selectedId = useMail((s) => s.selectedId);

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
          <button className="icon-btn" title="Обновить (⌘R)" onClick={() => void reload()}>
            <Icon name="refresh" size={15} />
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

      <div className="thread-scroll" ref={scrollRef}>
        {threads.length === 0 ? (
          <div className="palette-empty" style={{ paddingTop: 48 }}>
            Здесь пусто. Сбросьте фильтры или загляните в другую папку.
          </div>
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
