import { useState } from "react";
import type { Message } from "../types";
import { HtmlBody } from "./HtmlBody";

/** Text fallback, or the sandboxed HTML view with a per-message switch. */
export function MessageBody({ message }: { message: Message }) {
  const html = message.bodyHtml?.trim();
  const [asText, setAsText] = useState(false);
  const [images, setImages] = useState(false);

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
      </div>

      {asText ? (
        <div className="msg-body">{message.bodyText}</div>
      ) : (
        <HtmlBody html={html} allowImages={images} />
      )}
    </div>
  );
}
