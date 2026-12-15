import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { threadArchived, useMail } from "../state/store";
import { avatarColor, displayName, formatListDate, initials } from "../lib/format";
import { useWheelSwipe } from "../lib/useWheelSwipe";
import type { Account, ThreadSummary } from "../types";
import type { ContextMenuItem, SwipeAction } from "../state/store";
import { EmptyArt } from "./EmptyArt";
import { Icon, StarIcon, type IconName } from "./Icon";

const SWIPE_META: Record<SwipeAction, { icon: IconName; hex: string }> = {
  none: { icon: "x", hex: "#7d8590" },
  archive: { icon: "archive", hex: "#8b5cf6" },
  trash: { icon: "trash", hex: "#ff6b6b" },
  read: { icon: "check", hex: "#4ea1ff" },
  star: { icon: "star", hex: "#f2c14e" },
  snooze: { icon: "clock", hex: "#a78bfa" },
};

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

const ThreadRow = memo(function ThreadRow({
  thread,
  account,
  showAccount,
  archiving,
}: {
  thread: ThreadSummary;
  account?: Account;
  showAccount: boolean;
  archiving: boolean;
}) {
  const selectedId = useMail((s) => s.selectedId);
  const selection = useMail((s) => s.selection);
  const clickThread = useMail((s) => s.clickThread);
  const select = useMail((s) => s.select);
  const toggleStar = useMail((s) => s.toggleStar);
  const toggleRead = useMail((s) => s.toggleRead);
  const archive = useMail((s) => s.archive);
  const unarchive = useMail((s) => s.unarchive);
  const threads = useMail((s) => s.threads);
  const trash = useMail((s) => s.trash);
  const openSnooze = useMail((s) => s.openSnooze);
  const openComposer = useMail((s) => s.openComposer);
  const openContextMenu = useMail((s) => s.openContextMenu);
  const bulk = useMail((s) => s.bulk);
  const rowActions = useMail((s) => s.rowActions);
  const swipeLeft = useMail((s) => s.swipeLeft);
  const swipeRight = useMail((s) => s.swipeRight);
  const [swipeDx, setSwipeDx] = useState(0);
  const [swiping, setSwiping] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  const swipeArmed = useRef(false);
  const didSwipe = useRef(false);
  const active = selectedId === thread.id;
  const inSelection = selection.includes(thread.id);
  const selected = inSelection;
  const archived = threadArchived(thread);
  const allSelectedArchived =
    selection.length > 0 &&
    selection.every((id) => {
      const item = threads.find((candidate) => candidate.id === id);
      return item ? threadArchived(item) : false;
    });

  const openMenu = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const multi = selection.length > 1 && selection.includes(thread.id);
    const items: ContextMenuItem[] = multi
      ? [
          { label: `${selection.length} писем: прочитано`, icon: "check", run: () => void bulk("read") },
          { label: "Непрочитано", icon: "inbox", run: () => void bulk("unread") },
          { separator: true },
          { label: "В избранное", icon: "star", run: () => void bulk("star") },
          { label: "Отложить", icon: "clock", hint: "L", run: () => openSnooze(selection) },
          allSelectedArchived
            ? { label: "Вернуть в инбокс", icon: "inbox", hint: "E", run: () => void bulk("inbox") }
            : { label: "В архив", icon: "archive", hint: "E", run: () => void bulk("archive") },
          { label: "В корзину", icon: "trash", danger: true, run: () => void bulk("trash") },
        ]
      : [
          { label: "Открыть", icon: "inbox", run: () => void select(thread.id) },
          { separator: true },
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
            ? { label: "Вернуть в инбокс", icon: "inbox", hint: "E", run: () => void unarchive(thread.id) }
            : { label: "В архив", icon: "archive", hint: "E", run: () => void archive(thread.id) },
          { label: "В корзину", icon: "trash", danger: true, run: () => void trash(thread.id) },
        ];
    openContextMenu(event.clientX, event.clientY, items);
  };

  const runSwipeAction = (action: SwipeAction) => {
    if (action === "archive") {
      if (archived) void unarchive(thread.id);
      else void archive(thread.id);
    }
    else if (action === "trash") void trash(thread.id);
    else if (action === "read") void toggleRead(thread.id);
    else if (action === "star") void toggleStar(thread.id);
    else if (action === "snooze") openSnooze([thread.id]);
  };

  const finishSwipe = (dx: number) => {
    const action = dx < 0 ? swipeLeft : swipeRight;
    swipeArmed.current = false;
    setSwiping(false);
    if (Math.abs(dx) >= 72 && action !== "none") {
      // Let the row finish sliding out before the list mutates under it.
      setSwipeDx(dx < 0 ? -320 : 320);
      window.setTimeout(() => {
        setSwipeDx(0);
        runSwipeAction(action);
      }, 120);
    } else {
      setSwipeDx(0);
    }
  };

  const swipeAction = swipeDx < 0 ? swipeLeft : swipeRight;
  const swipeMeta = SWIPE_META[swipeAction];
  const swipeIconVisible = (swiping || swipeDx !== 0) && swipeAction !== "none";
  const swipeStrength = Math.min(1, Math.abs(swipeDx) / 110);

  useWheelSwipe(rowRef, {
    enabled: swipeLeft !== "none" || swipeRight !== "none",
    threshold: 80,
    onProgress: (dx) => {
      setSwiping(true);
      setSwipeDx(dx);
    },
    onTrigger: (direction) => {
      const action = direction < 0 ? swipeLeft : swipeRight;
      if (action === "none") {
        setSwiping(false);
        setSwipeDx(0);
        return;
      }
      setSwipeDx(direction < 0 ? -320 : 320);
      window.setTimeout(() => {
        setSwipeDx(0);
        setSwiping(false);
        runSwipeAction(action);
      }, 120);
    },
    onCancel: () => {
      setSwiping(false);
      setSwipeDx(0);
    },
  });

  return (
    <div
      ref={rowRef}
      onContextMenu={openMenu}
      className={`thread-row${thread.unread ? " unread" : ""}${active ? " active" : ""}${
        selected ? " selected" : ""
      }${archiving ? " archiving" : ""}${swiping ? " swiping" : ""}`}
      style={{
        background: swipeIconVisible ? `${swipeMeta.hex}16` : undefined,
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        if ((event.target as HTMLElement).closest("button")) return;
        swipeStart.current = { x: event.clientX, y: event.clientY };
        swipeArmed.current = false;
        didSwipe.current = false;
      }}
      onPointerMove={(event) => {
        const start = swipeStart.current;
        if (!start) return;
        const dx = event.clientX - start.x;
        const dy = event.clientY - start.y;
        if (!swipeArmed.current) {
          if (Math.abs(dx) < 10 || Math.abs(dx) <= Math.abs(dy)) return;
          swipeArmed.current = true;
          didSwipe.current = true;
          setSwiping(true);
          event.currentTarget.setPointerCapture(event.pointerId);
        }
        setSwipeDx(Math.max(-160, Math.min(160, dx)));
      }}
      onPointerUp={() => {
        const start = swipeStart.current;
        swipeStart.current = null;
        if (!start) return;
        if (swipeArmed.current) finishSwipe(swipeDx);
      }}
      onPointerCancel={() => {
        swipeStart.current = null;
        swipeArmed.current = false;
        setSwiping(false);
        setSwipeDx(0);
      }}
      onClick={(event) => {
        if (didSwipe.current) {
          didSwipe.current = false;
          return;
        }
        void clickThread(
          thread.id,
          event.shiftKey ? "range" : event.metaKey || event.ctrlKey ? "toggle" : "single",
        );
      }}
      onDoubleClick={() => void select(thread.id)}
      role="button"
      tabIndex={-1}
      aria-selected={selected}
    >
      {swipeIconVisible && (
        <span
          className="row-swipe-icon"
          style={{
            [swipeDx > 0 ? "left" : "right"]: 18,
            color: swipeMeta.hex,
            opacity: 0.35 + swipeStrength * 0.65,
          }}
        >
          <Icon name={swipeMeta.icon} size={18} />
        </span>
      )}
      <div
        className="row-content"
        style={{
          transform: swipeDx !== 0 ? `translateX(${swipeDx}px)` : undefined,
          transition: swiping ? "none" : "transform 160ms cubic-bezier(0.2, 0.9, 0.25, 1)",
        }}
      >
      <button
        type="button"
        className={`row-avatar-btn${inSelection ? " checked" : ""}`}
        data-tip={inSelection ? "Снять выделение" : "Выбрать письмо (Shift — диапазон)"}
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
          {thread.unread && <span className="unread-dot" />}
          <span className="row-subject">{thread.subject}</span>
          {thread.hasAttachments && (
            <Icon name="paperclip" size={11} style={{ color: "var(--text-4)", flex: "none" }} />
          )}
          {archived && (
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
          <span className="row-sender">{threadSender(thread)}</span>
          {showAccount && account && (
            <span
              className="row-account"
              style={{
                color: account.color,
                background: `${account.color}18`,
                borderColor: `${account.color}3d`,
              }}
              data-tip={`Почта: ${account.name} · ${account.email}`}
            >
              <span className="row-account-dot" style={{ background: account.color }} />
              {account.name}
            </span>
          )}
          <span className="row-snippet">{thread.snippet}</span>
        </div>
      </div>

      {rowActions && (
        <div className="row-actions" onClick={(e) => e.stopPropagation()}>
        <button
          className={`star-btn${thread.starred ? " on" : ""}`}
          data-tip={thread.starred ? "Убрать из избранного (S)" : "В избранное (S)"}
          onClick={() => void toggleStar(thread.id)}
        >
          <StarIcon filled={thread.starred} size={13} />
        </button>
        <button
          className="icon-btn"
          data-tip={thread.unread ? "Прочитано (U)" : "Непрочитано (U)"}
          onClick={() => void toggleRead(thread.id)}
        >
          <Icon name={thread.unread ? "check" : "inbox"} size={13} />
        </button>
        <button
          className="icon-btn"
          data-tip="Отложить (L)"
          onClick={() => openSnooze([thread.id])}
        >
          <Icon name="clock" size={13} />
        </button>
        <button
          className="icon-btn"
          data-tip={archived ? "Вернуть в инбокс (E)" : "В архив (E)"}
          onClick={() => void (archived ? unarchive(thread.id) : archive(thread.id))}
        >
          <Icon name={archived ? "inbox" : "archive"} size={13} />
        </button>
        </div>
      )}
      </div>
    </div>
  );
});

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
  const selectedArchived =
    selection.length > 0 &&
    selection.every((id) => {
      const item = threads.find((candidate) => candidate.id === id);
      return item ? threadArchived(item) : false;
    });
  const bulk = useMail((s) => s.bulk);
  const clearSelection = useMail((s) => s.clearSelection);
  const archivingIds = useMail((s) => s.archivingIds);

  const scrollRef = useRef<HTMLDivElement>(null);
  const unreadCount = useMemo(() => threads.filter((t) => t.unread).length, [threads]);
  const showAccount = !accountId && accounts.length > 1;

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
      <header className="list-header" data-tauri-drag-region>
        <span className="list-title" data-tauri-drag-region>{title}</span>
        <span className="list-count" data-tauri-drag-region>{threads.length}</span>
        <div className="list-actions">
          <button
            className="icon-btn"
            data-tip="Синхронизировать (⌘R)"
            onClick={() => void sync()}
          >
            <span className={syncing ? "spin" : ""}>
              <Icon name="refresh" size={15} />
            </span>
          </button>
          <button
            className={`icon-btn${unreadOnly ? " on" : ""}`}
            data-tip="Показать только непрочитанные"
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
            <button className="bulk-btn" data-tip="Прочитано (U)" onClick={() => void bulk("read")}>
              <Icon name="check" size={14} />
            </button>
            <button className="bulk-btn" data-tip="Непрочитано" onClick={() => void bulk("unread")}>
              <Icon name="inbox" size={14} />
            </button>
            <button className="bulk-btn" data-tip="В избранное (S)" onClick={() => void bulk("star")}>
              <Icon name="star" size={14} />
            </button>
            <button
              className="bulk-btn"
              data-tip={selectedArchived ? "Вернуть в инбокс (E)" : "В архив (E)"}
              onClick={() => void bulk(selectedArchived ? "inbox" : "archive")}
            >
              <Icon name={selectedArchived ? "inbox" : "archive"} size={14} />
            </button>
            <button className="bulk-btn danger" data-tip="В корзину" onClick={() => void bulk("trash")}>
              <Icon name="trash" size={14} />
            </button>
          </div>
          <button className="icon-btn" data-tip="Снять выделение (Esc)" onClick={clearSelection}>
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
                  <ThreadRow
                    thread={thread}
                    account={accounts.find((a) => a.id === thread.accountId)}
                    showAccount={showAccount}
                    archiving={archivingIds.includes(thread.id)}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
