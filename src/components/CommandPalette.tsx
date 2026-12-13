import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { useMail } from "../state/store";
import type { SearchHit } from "../types";
import { Icon, type IconName } from "./Icon";

interface ActionItem {
  kind: "action";
  id: string;
  label: string;
  hint?: string;
  icon: IconName;
  run: () => void;
}

interface HitItem {
  kind: "hit";
  hit: SearchHit;
}

type Item = ActionItem | HitItem;

export function CommandPalette() {
  const open = useMail((s) => s.paletteOpen);
  const setOpen = useMail((s) => s.setPaletteOpen);
  const setView = useMail((s) => s.setView);
  const setFilters = useMail((s) => s.setFilters);
  const reload = useMail((s) => s.reload);
  const setAddOpen = useMail((s) => s.setAddOpen);
  const openComposer = useMail((s) => s.openComposer);
  const openRules = useMail((s) => s.openRules);
  const openSettings = useMail((s) => s.openSettings);
  const openThread = useMail((s) => s.openThread);
  const openTab = useMail((s) => s.openTab);
  const closeTab = useMail((s) => s.closeTab);
  const pushToast = useMail((s) => s.pushToast);

  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const actions = useMemo<ActionItem[]>(
    () => [
      {
        kind: "action",
        id: "compose",
        label: "Написать письмо",
        hint: "C",
        icon: "send",
        run: () => openComposer("new"),
      },
      {
        kind: "action",
        id: "new-tab",
        label: "Новая вкладка письма",
        hint: "⌘T",
        icon: "plus",
        run: () => void openTab(),
      },
      {
        kind: "action",
        id: "close-tab",
        label: "Закрыть вкладку",
        hint: "⌘W",
        icon: "x",
        run: () => void closeTab(),
      },
      {
        kind: "action",
        id: "unified",
        label: "Единый инбокс",
        hint: "G I",
        icon: "inbox",
        run: () => void setView("unified"),
      },
      {
        kind: "action",
        id: "unread",
        label: "Показать только непрочитанные",
        icon: "filter",
        run: () => void setFilters({ unreadOnly: true }),
      },
      {
        kind: "action",
        id: "starred",
        label: "Избранное",
        icon: "star",
        run: () => void setView("starred"),
      },
      {
        kind: "action",
        id: "archive",
        label: "Архив",
        icon: "archive",
        run: () => void setView("archive"),
      },
      {
        kind: "action",
        id: "refresh",
        label: "Обновить почту",
        hint: "⌘R",
        icon: "refresh",
        run: () => void reload(),
      },
      {
        kind: "action",
        id: "add-account",
        label: "Добавить аккаунт",
        icon: "plus",
        run: () => setAddOpen(true),
      },
      {
        kind: "action",
        id: "rules",
        label: "Правила и автосортировка",
        icon: "filter",
        run: () => void openRules(),
      },
      {
        kind: "action",
        id: "settings",
        label: "Настройки",
        icon: "settings",
        run: () => openSettings(),
      },
    ],
    [openComposer, openRules, openSettings, pushToast, reload, setAddOpen, setFilters, setView, openTab, closeTab],
  );

  const filteredActions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter((a) => a.label.toLowerCase().includes(q));
  }, [actions, query]);

  const items = useMemo<Item[]>(
    () => [...filteredActions, ...hits.map((hit) => ({ kind: "hit" as const, hit }))],
    [filteredActions, hits],
  );

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setHits([]);
    setActive(0);
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (q.length < 2) {
      setHits([]);
      return;
    }
    let cancelled = false;
    const id = window.setTimeout(() => {
      void api.search(q, 6).then((result) => {
        if (!cancelled) {
          setHits(result);
          setActive(0);
        }
      });
    }, 130);
    return () => {
      cancelled = true;
      window.clearTimeout(id);
    };
  }, [query, open]);

  useEffect(() => {
    const node = listRef.current?.querySelector<HTMLElement>(".palette-item.active");
    node?.scrollIntoView({ block: "nearest" });
  }, [active]);

  if (!open) return null;

  const execute = (item: Item | undefined) => {
    if (!item) return;
    setOpen(false);
    if (item.kind === "action") item.run();
    else void openThread(item.hit.threadId);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((i) => Math.min(items.length - 1, i + 1));
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((i) => Math.max(0, i - 1));
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      execute(items[active]);
    }
  };

  return (
    <div className="palette-overlay" onMouseDown={() => setOpen(false)}>
      <div className="palette" onMouseDown={(e) => e.stopPropagation()}>
        <div className="palette-input-row">
          <Icon name="search" size={17} />
          <input
            ref={inputRef}
            className="palette-input"
            placeholder="Поиск: слово, from:, subject:, in:archive, has:attachment"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            spellCheck={false}
          />
          <kbd>esc</kbd>
        </div>

        <div className="palette-list" ref={listRef}>
          {filteredActions.length > 0 && (
            <>
              <div className="palette-group">Команды</div>
              {filteredActions.map((action) => {
                const index = items.indexOf(action);
                return (
                  <button
                    key={action.id}
                    className={`palette-item${index === active ? " active" : ""}`}
                    onMouseMove={() => setActive(index)}
                    onClick={() => execute(action)}
                  >
                    <Icon name={action.icon} size={15} className="p-icon" />
                    <span className="p-main">{action.label}</span>
                    {action.hint && <kbd>{action.hint}</kbd>}
                  </button>
                );
              })}
            </>
          )}

          {hits.length > 0 && (
            <>
              <div className="palette-group">Письма</div>
              {hits.map((hit, i) => {
                const index = filteredActions.length + i;
                return (
                  <button
                    key={hit.messageId}
                    className={`palette-item${index === active ? " active" : ""}`}
                    onMouseMove={() => setActive(index)}
                    onClick={() => execute({ kind: "hit", hit })}
                  >
                    <Icon name="file" size={15} className="p-icon" />
                    <span className="p-main">
                      {hit.subject}
                      <span className="p-sub"> — {hit.sender}</span>
                    </span>
                  </button>
                );
              })}
            </>
          )}

          {items.length === 0 && (
            <div className="palette-empty">
              Ничего не нашлось. Попробуйте другое слово — поиск идёт по всей почте, офлайн.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
