import { useEffect, useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { api, isTauri } from "../lib/api";
import type { PersonSuggestion } from "../types";
import { useMail } from "../state/store";
import { Icon } from "./Icon";

const TITLES = {
  new: "Новое письмо",
  reply: "Ответ",
  replyAll: "Ответ всем",
  forward: "Переслать",
};

export function Composer() {
  const draft = useMail((s) => s.composer);
  const accounts = useMail((s) => s.accounts);
  const update = useMail((s) => s.updateComposer);
  const requestClose = useMail((s) => s.requestCloseComposer);
  const send = useMail((s) => s.sendComposer);
  const pushToast = useMail((s) => s.pushToast);

  const toRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const open = draft !== null;
  const [suggestions, setSuggestions] = useState<PersonSuggestion[]>([]);
  const [showBcc, setShowBcc] = useState(false);
  const minimized = useMail((s) => s.composerMinimized);
  const setMinimized = useMail((s) => s.setComposerMinimized);

  useEffect(() => {
    if (!open) return;
    setShowBcc(false);
    setMinimized(false);
    void api
      .suggestPeople("", 100)
      .then(setSuggestions)
      .catch(() => setSuggestions([]));
  }, [open]);

  useEffect(() => {
    if (!open || minimized) return;
    const id = window.setTimeout(() => {
      if (toRef.current && !toRef.current.value) toRef.current.focus();
      else if (bodyRef.current) {
        bodyRef.current.focus();
        // Replies start above the quote/signature, not after them.
        if (draft.mode !== "new" || draft.body.startsWith("\n\n-- ")) {
          bodyRef.current.setSelectionRange(0, 0);
        }
      }
    }, 30);

    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        void send();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, minimized, send]);

  if (!draft) return null;

  if (minimized) {
    return (
      <div
        className="composer-mini"
        role="button"
        tabIndex={0}
        data-tip="Развернуть письмо"
        onClick={() => setMinimized(false)}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            setMinimized(false);
          }
        }}
      >
        <span className="composer-mini-icon">
          <Icon name="send" size={14} />
        </span>
        <span className="composer-mini-text">
          <span className="composer-mini-title">
            {draft.subject.trim() || TITLES[draft.mode]}
          </span>
          <span className="composer-mini-sub">{draft.to.trim() || "Без получателя"}</span>
        </span>
        <span className="composer-mini-actions">
          <button
            className="icon-btn"
            data-tip="Отправить (⌘⏎)"
            onClick={(event) => {
              event.stopPropagation();
              void send();
            }}
          >
            <Icon name="send" size={14} />
          </button>
          <button
            className="icon-btn"
            data-tip="Развернуть"
            onClick={(event) => {
              event.stopPropagation();
              setMinimized(false);
            }}
          >
            <Icon name="panel" size={14} />
          </button>
          <button
            className="icon-btn"
            data-tip="Закрыть"
            onClick={(event) => {
              event.stopPropagation();
              requestClose();
            }}
          >
            <Icon name="x" size={14} />
          </button>
        </span>
      </div>
    );
  }

  const attach = async () => {
    if (!isTauri) {
      pushToast("Вложения доступны в приложении");
      return;
    }
    const picked = await openDialog({ multiple: true });
    if (!picked) return;
    const paths = Array.isArray(picked) ? picked : [picked];
    update({
      attachments: [
        ...draft.attachments,
        ...paths.map((path) => ({
          path,
          name: path.split("/").pop() ?? path,
        })),
      ],
    });
  };

  return (
    <div className="dialog-overlay composer-overlay" onMouseDown={requestClose}>
      <div className="composer" onMouseDown={(e) => e.stopPropagation()}>
        <div className="composer-head">
          <div className="dialog-icon">
            <Icon name="send" size={16} />
          </div>
          <div className="composer-title">{TITLES[draft.mode]}</div>
          <button
            className="icon-btn"
            data-tip="Свернуть в окно"
            onClick={() => setMinimized(true)}
          >
            <Icon name="chevron-down" size={14} />
          </button>
          <button className="icon-btn" data-tip="Закрыть (Esc)" onClick={requestClose}>
            <Icon name="x" size={14} />
          </button>
        </div>

        <div className="composer-form">
          <label className="composer-line">
            <span>От</span>
            <select
              value={draft.accountId}
              onChange={(e) => update({ accountId: e.target.value })}
            >
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name} · {account.email}
                </option>
              ))}
            </select>
          </label>

          <label className="composer-line">
            <span>Кому</span>
            <input
              ref={toRef}
              list="people-suggest"
              value={draft.to}
              onChange={(e) => update({ to: e.target.value })}
              placeholder="name@example.com, second@example.com"
              spellCheck={false}
            />
          </label>

          <label className="composer-line">
            <span>Копия</span>
            <input
              list="people-suggest"
              value={draft.cc}
              onChange={(e) => update({ cc: e.target.value })}
              placeholder="необязательно"
              spellCheck={false}
            />
          </label>

          {showBcc ? (
            <label className="composer-line">
              <span>Скрытая</span>
              <input
                list="people-suggest"
                value={draft.bcc}
                onChange={(e) => update({ bcc: e.target.value })}
                placeholder="скрытая копия"
                spellCheck={false}
              />
            </label>
          ) : (
            <button
              type="button"
              className="composer-toggle"
              onClick={() => setShowBcc(true)}
            >
              + Скрытая копия
            </button>
          )}

          <datalist id="people-suggest">
            {suggestions.map((person) => (
              <option key={person.email} value={person.email}>
                {person.name || person.email}
              </option>
            ))}
          </datalist>

          <label className="composer-line">
            <span>Тема</span>
            <input
              value={draft.subject}
              onChange={(e) => update({ subject: e.target.value })}
              placeholder="О чём письмо"
            />
          </label>

          <textarea
            ref={bodyRef}
            className="composer-body"
            value={draft.body}
            onChange={(e) => update({ body: e.target.value })}
            placeholder="Текст письма…"
            spellCheck
          />
        </div>

        {draft.attachments.length > 0 && (
          <div className="composer-attachments">
            {draft.attachments.map((file) => (
              <span className="composer-attachment" key={file.path}>
                <Icon name="paperclip" size={12} />
                {file.name}
                <button
                  className="composer-attachment-remove"
                  data-tip="Убрать"
                  onClick={() =>
                    update({
                      attachments: draft.attachments.filter((item) => item.path !== file.path),
                    })
                  }
                >
                  <Icon name="x" size={11} />
                </button>
              </span>
            ))}
          </div>
        )}

        {draft.error && <div className="dialog-error composer-error">{draft.error}</div>}

        <div className="composer-actions">
          <span className="composer-hint">
            <kbd>⌘⏎</kbd> отправить
          </span>
          <button className="btn" onClick={() => void attach()} disabled={draft.sending}>
            <Icon name="paperclip" size={13} />
            Прикрепить
          </button>
          <button className="btn" onClick={requestClose} disabled={draft.sending}>
            Отмена
          </button>
          <button className="btn primary" onClick={() => void send()} disabled={draft.sending}>
            <Icon name="send" size={13} />
            {draft.sending ? "Отправляем…" : "Отправить"}
          </button>
        </div>
      </div>
    </div>
  );
}
