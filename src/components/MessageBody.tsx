import { useEffect, useState } from "react";
import { useMail } from "../state/store";
import type { Message } from "../types";
import { HtmlBody } from "./HtmlBody";

/** Text fallback, or the sandboxed HTML view with a per-message switch. */
export function MessageBody({ message }: { message: Message }) {
  const html = message.bodyHtml?.trim();
  const sender = message.from.email.toLowerCase();
  const trusted = useMail((s) => s.trustedSenders.includes(sender));
  const trustSender = useMail((s) => s.trustSender);
  const [asText, setAsText] = useState(false);
  const [images, setImages] = useState(trusted);

  // Trusting a sender elsewhere (contact card) takes effect immediately.
  useEffect(() => {
    if (trusted) setImages(true);
  }, [trusted]);

  if (!html) {
    return <div className="msg-body">{message.bodyText}</div>;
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
          <span
            className="chip active"
            data-tip="Этот отправитель в списке доверенных: картинки загружаются всегда"
          >
            Картинки всегда
          </span>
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
