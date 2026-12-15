import { useEffect, useRef, useState } from "react";
import type { Message } from "../types";
import { useMail } from "../state/store";
import { MessageBody } from "./MessageBody";

/**
 * Long threads can hold dozens of HTML emails. Mount the body only when it
 * comes near the reader viewport; the body itself is fetched separately from
 * the thread headers. The first message is always eager so the opening screen
 * never waits for an observer callback.
 */
export function LazyMessageBody({
  message,
  eager,
}: {
  message: Message;
  eager: boolean;
}) {
  const slotRef = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(eager);
  const loadBodies = useMail((state) => state.loadMessageBodies);

  useEffect(() => {
    if (shown && message.bodyLoaded === false) {
      loadBodies([message.id]);
    }
  }, [shown, message.bodyLoaded, message.id, loadBodies]);

  useEffect(() => {
    if (shown) return;
    const slot = slotRef.current;
    if (!slot) return;
    if (typeof IntersectionObserver === "undefined") {
      setShown(true);
      return;
    }
    const root = slot.closest(".reader-scroll");
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShown(true);
          observer.disconnect();
        }
      },
      { root, rootMargin: "800px 0px", threshold: 0 },
    );
    observer.observe(slot);
    return () => observer.disconnect();
  }, [shown]);

  return (
    <div className="msg-body-slot" ref={slotRef}>
      {shown && message.bodyLoaded !== false ? (
        <MessageBody message={message} />
      ) : (
        <div className="msg-body-placeholder" aria-hidden="true" />
      )}
    </div>
  );
}
