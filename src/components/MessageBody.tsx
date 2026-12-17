import { useEffect, useState } from "react";
import { useMail } from "../state/store";
import type { Message } from "../types";
import { HtmlBody } from "./HtmlBody";
import { Icon } from "./Icon";
import { parseUnsubscribe } from "../lib/unsubscribe";

/** Text fallback, or the sandboxed HTML view with a per-message switch. */
export function MessageBody({ message }: { message: Message }) {
  const html = message.bodyHtml?.trim();
  const sender = message.from.email.toLowerCase();
  const trusted = useMail((s) => s.trustedSenders.includes(sender));
  const trustSender = useMail((s) => s.trustSender);
  const untrustSender = useMail((s) => s.untrustSender);
  const unsubscribeFrom = useMail((s) => s.unsubscribeFrom);
  const unsubscribed = useMail((s) => s.unsubscribedIds.includes(message.id));
  const [asText, setAsText] = useState(false);
  const [images, setImages] = useState(trusted);

  // Trusting a sender elsewhere (contact card) takes effect immediately.
  useEffect(() => {
    if (trusted) setImages(true);
  }, [trusted]);

  const unsubscribe = parseUnsubscribe(
    message.listUnsubscribe,
    message.listUnsubscribePost,
  );

  const unsubscribeBar = (unsubscribed || unsubscribe) && (
    <div className="html-bar">
      {unsubscribed ? (
        <span className="chip unsubscribed-chip" data-tip="Вы отписались от этой рассылки">
          <Icon name="check" size={11} />
          Отписались
        </span>
      ) : (
        unsubscribe && (
          <button
            className="chip unsubscribe-chip"
            data-tip={
              unsubscribe.oneClick
                ? "Отписаться в один клик"
                : unsubscribe.mailto
                  ? "Открыть письмо для отписки"
                  : "Открыть страницу отписки в браузере"
            }
            onClick={() => void unsubscribeFrom(message)}
          >
            <Icon name="x" size={11} />
            Отписаться
          </button>
        )
      )}
    </div>
  );

  if (!html) {
    return (
      <div className="msg-body-slot">
        {unsubscribeBar}
        <div className="msg-body">{message.bodyText}</div>
      </div>
    );
  }

  return (
    <div className="msg-body-html">
      <div className="html-bar">
        <button
          className={`chip${!asText ? " active" : ""}`}
          onClick={() => setAsText(false)}
        >
          HTML
        </button>
        <button
          className={`chip${asText ? " active" : ""}`}
          onClick={() => setAsText(true)}
        >
          Текст
        </button>
        {!asText && !images && (
          <button className="chip" onClick={() => setImages(true)}>
            Показать картинки
          </button>
        )}
        {!asText && !trusted && (
          <button
            className="chip"
            data-tip={`Всегда загружать картинки с ${message.from.email}`}
            onClick={() => {
              trustSender(message.from.email);
              setImages(true);
            }}
          >
            Всегда
          </button>
        )}
        {!asText && trusted && (
          <button
            className="chip active"
            data-tip="Картинки загружаются автоматически. Нажмите, чтобы вернуть блокировку"
            onClick={() => {
              untrustSender(message.from.email);
              setImages(false);
            }}
          >
            Картинки всегда
            <Icon name="x" size={10} />
          </button>
        )}
        {unsubscribed ? (
          <span className="chip unsubscribed-chip" data-tip="Вы отписались от этой рассылки">
            <Icon name="check" size={11} />
            Отписались
          </span>
        ) : (
          unsubscribe && (
            <button
              className="chip unsubscribe-chip"
              data-tip={
                unsubscribe.oneClick
                  ? "Отписаться в один клик"
                  : unsubscribe.mailto
                    ? "Открыть письмо для отписки"
                    : "Открыть страницу отписки в браузере"
              }
              onClick={() => void unsubscribeFrom(message)}
            >
              <Icon name="x" size={11} />
              Отписаться
            </button>
          )
        )}
      </div>

      {asText ? (
        <div className="msg-body">{message.bodyText}</div>
      ) : (
        <HtmlBody html={html} allowImages={images} />
      )}
    </div>
  );
}
