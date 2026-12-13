import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useMail } from "../state/store";
import type { ContactMessage } from "../types";
import { contactColor, contactInitial } from "./Sidebar";
import { Icon } from "./Icon";

type Direction = "sent" | "received";

function lastSeenLabel(timestamp: number): string {
  if (!timestamp) return "ещё не было переписки";
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "ещё не было переписки";
  return `последний контакт ${new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date)}`;
}

function messageDate(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "";
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(date);
}

/**
 * The right-hand surface for the "Контакты" tab. The list lives in the
 * sidebar, so this pane is one address book card rather than another list.
 */
export function ContactsView() {
  const contacts = useMail((s) => s.contacts);
  const contactEmail = useMail((s) => s.contactEmail);
  const contactsLoading = useMail((s) => s.contactsLoading);
  const loadContacts = useMail((s) => s.loadContacts);
  const openComposer = useMail((s) => s.openComposer);
  const openThread = useMail((s) => s.openThread);
  const pushToast = useMail((s) => s.pushToast);
  const trustedSenders = useMail((s) => s.trustedSenders);
  const trustSender = useMail((s) => s.trustSender);
  const untrustSender = useMail((s) => s.untrustSender);

  const person = contacts.find((c) => c.email === contactEmail) ?? null;
  const trusted = person ? trustedSenders.includes(person.email.toLowerCase()) : false;

  const [history, setHistory] = useState<Direction | null>(null);
  const [messages, setMessages] = useState<ContactMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Another contact means a fresh card, not somebody else's correspondence.
  useEffect(() => {
    setHistory(null);
  }, [contactEmail]);

  useEffect(() => {
    if (!history || !person) {
      setMessages([]);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .listContactMessages(person.email, history, 200)
      .then((list) => {
        if (!cancelled) setMessages(list);
      })
      .catch((cause) => {
        if (cancelled) return;
        setMessages([]);
        setError(String(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [history, person?.email]);

  const write = () => {
    if (!person) return;
    void openComposer("new", undefined, {
      to: person.email,
      skipSavedDraft: true,
    });
  };

  const copy = async () => {
    if (!person) return;
    try {
      await navigator.clipboard.writeText(person.email);
      pushToast("Адрес скопирован");
    } catch {
      pushToast(person.email);
    }
  };

  return (
    <section className="contacts-pane">
      <header className="contacts-header" data-tauri-drag-region>
        <span className="contacts-header-title" data-tauri-drag-region>
          Контакты
        </span>
        <span className="contacts-header-count" data-tauri-drag-region>
          {contacts.length > 0 ? contacts.length : ""}
        </span>
        <div className="spacer" data-tauri-drag-region />
        <button
          className="icon-btn"
          data-tip="Обновить список"
          onClick={() => void loadContacts()}
          disabled={contactsLoading}
        >
          <span className={contactsLoading ? "spin" : ""}>
            <Icon name="refresh" size={14} />
          </span>
        </button>
      </header>

      {person && history ? (
        <div className="contact-history">
          <div className="contact-history-head">
            <button
              className="icon-btn"
              data-tip="К контакту"
              onClick={() => setHistory(null)}
            >
              <Icon name="chevron-left" size={16} />
            </button>
            <div className="contact-history-who">
              <span className="contact-history-name">{person.name || person.email}</span>
              <span className="contact-history-sub">
                {history === "sent" ? "что я отправлял" : "что мне приходило"}
              </span>
            </div>
            <div className="contact-history-tabs">
              <button
                className={`contact-history-tab${history === "sent" ? " active" : ""}`}
                onClick={() => setHistory("sent")}
              >
                Отправленные
                <span>{person.sent}</span>
              </button>
              <button
                className={`contact-history-tab${history === "received" ? " active" : ""}`}
                onClick={() => setHistory("received")}
              >
                Полученные
                <span>{person.received}</span>
              </button>
            </div>
          </div>

          <div className="contact-history-list">
            {loading ? (
              <div className="contact-history-state">
                <span className="chip-loader" />
                <span>Загружаем письма…</span>
              </div>
            ) : error ? (
              <div className="contact-history-state">
                <Icon name="alert" size={22} />
                <span>Не удалось загрузить переписку</span>
                <button className="btn" onClick={() => setHistory(history)}>
                  Повторить
                </button>
              </div>
            ) : messages.length === 0 ? (
              <div className="contact-history-state">
                <Icon name={history === "sent" ? "send" : "inbox"} size={24} />
                <span>
                  {history === "sent"
                    ? "Вы ещё не писали этому человеку"
                    : "Писем от этого человека пока нет"}
                </span>
              </div>
            ) : (
              <div className="contact-history-inner">
                {messages.map((message) => (
                  <button
                    key={message.messageId}
                    className={`contact-msg${message.unread ? " unread" : ""}`}
                    onClick={() => void openThread(message.threadId)}
                  >
                    <span className="contact-msg-dot" />
                    <span className="contact-msg-main">
                      <span className="contact-msg-top">
                        <span className="contact-msg-subject">
                          {message.subject || "(без темы)"}
                        </span>
                        <span className="contact-msg-date">{messageDate(message.date)}</span>
                      </span>
                      <span className="contact-msg-snippet">
                        {message.snippet || "Пустое письмо"}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="contacts-body">
          {person ? (
            <article className="contact-card-lg">
              <div
                className="contact-avatar-lg"
                style={{ background: contactColor(person.email) }}
              >
                {contactInitial(person)}
              </div>
              <h2 className="contact-name-lg">{person.name || person.email}</h2>
              {person.name && <div className="contact-email-lg">{person.email}</div>}
              <div className="contact-meta">{lastSeenLabel(person.lastSeen)}</div>

              <div className="contact-stats">
                <button
                  className="contact-stat"
                  onClick={() => setHistory("sent")}
                  data-tip="Посмотреть отправленные"
                >
                  <span className="contact-stat-value">{person.sent}</span>
                  <span className="contact-stat-label">
                    отправлено
                    <Icon name="chevron-right" size={9} />
                  </span>
                </button>
                <button
                  className="contact-stat"
                  onClick={() => setHistory("received")}
                  data-tip="Посмотреть полученные"
                >
                  <span className="contact-stat-value">{person.received}</span>
                  <span className="contact-stat-label">
                    получено
                    <Icon name="chevron-right" size={9} />
                  </span>
                </button>
              </div>

              <div className="contact-actions">
                <button className="btn primary" onClick={write}>
                  <Icon name="send" size={13} />
                  Написать
                </button>
                <button className="btn" onClick={() => void copy()}>
                  <Icon name="file" size={13} />
                  Скопировать адрес
                </button>
              </div>

              <div className="contact-trust">
                <button
                  className={`toggle${trusted ? " on" : ""}`}
                  aria-pressed={trusted}
                  data-tip={
                    trusted
                      ? "Картинки из писем этого человека загружаются всегда"
                      : "Загружать картинки из писем этого человека без лишнего клика"
                  }
                  onClick={() =>
                    trusted ? untrustSender(person.email) : trustSender(person.email)
                  }
                >
                  <span className="toggle-track">
                    <span className="toggle-knob" />
                  </span>
                  <span className="toggle-text">Показывать картинки всегда</span>
                </button>
              </div>
            </article>
          ) : (
            <div className="contacts-empty">
              <Icon name="users" size={34} />
              <div className="contacts-empty-title">
                {contacts.length === 0 ? "Контактов пока нет" : "Выберите контакт"}
              </div>
              <div className="contacts-empty-hint">
                {contacts.length === 0
                  ? "Адресная книга соберётся сама из вашей переписки."
                  : "Список контактов — в левой панели."}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
