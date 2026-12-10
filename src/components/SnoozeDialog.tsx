import { useEffect, useMemo, useState } from "react";
import { formatSnooze } from "../lib/format";
import { useMail } from "../state/store";
import { Icon } from "./Icon";

function at(days: number, hour = 9, minute = 0): number {
  const date = new Date();
  date.setDate(date.getDate() + days);
  date.setHours(hour, minute, 0, 0);
  return date.getTime();
}

/** +3h, but never into the small hours: falls back to tomorrow 09:00. */
function laterToday(): number {
  const date = new Date();
  date.setHours(date.getHours() + 3, 0, 0, 0);
  if (date.getHours() >= 21) return at(1);
  return date.getTime();
}

function weekend(): number {
  const day = new Date().getDay();
  const delta = (6 - day + 7) % 7 || 7;
  return at(delta);
}

export function SnoozeDialog() {
  const open = useMail((s) => s.snoozeOpen);
  const close = useMail((s) => s.closeSnooze);
  const apply = useMail((s) => s.applySnooze);
  const unsnooze = useMail((s) => s.unsnoozeNow);
  const targets = useMail((s) => s.snoozeTargets);
  const threads = useMail((s) => s.threads);

  const [custom, setCustom] = useState("");

  const anySnoozed = useMemo(
    () => threads.some((t) => targets.includes(t.id) && t.snoozedUntil > Date.now()),
    [threads, targets],
  );

  useEffect(() => {
    if (!open) return;
    const date = new Date();
    date.setDate(date.getDate() + 1);
    date.setHours(9, 0, 0, 0);
    const pad = (n: number) => String(n).padStart(2, "0");
    setCustom(
      `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T09:00`,
    );
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  if (!open) return null;

  const options = [
    { label: "Позже", hint: formatSnooze(laterToday()), ts: laterToday() },
    { label: "Завтра утром", hint: "09:00", ts: at(1) },
    { label: "В выходные", hint: "сб, 09:00", ts: weekend() },
    { label: "Через неделю", hint: "09:00", ts: at(7) },
  ];

  const submitCustom = () => {
    const ts = new Date(custom).getTime();
    if (!Number.isFinite(ts) || ts <= Date.now()) return;
    void apply(ts);
  };

  return (
    <div className="dialog-overlay" onMouseDown={close}>
      <div className="palette snooze" onMouseDown={(e) => e.stopPropagation()}>
        <div className="palette-input-row" style={{ height: 48 }}>
          <Icon name="clock" size={16} />
          <span style={{ flex: 1, fontSize: 13, color: "var(--text-2)" }}>
            Отложить {targets.length > 1 ? `${targets.length} письма` : "письмо"}
          </span>
          <kbd>esc</kbd>
        </div>

        <div className="snooze-body">
          {options.map((option) => (
            <button
              key={option.label}
              className="snooze-option"
              onClick={() => void apply(option.ts)}
            >
              <Icon name="clock" size={14} />
              <span>{option.label}</span>
              <span className="snooze-hint">{option.hint}</span>
            </button>
          ))}

          <div className="snooze-custom">
            <input
              type="datetime-local"
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submitCustom();
              }}
            />
            <button className="btn primary" onClick={submitCustom}>
              Отложить
            </button>
          </div>

          {anySnoozed && (
            <button className="snooze-option" onClick={() => void unsnooze()}>
              <Icon name="inbox" size={14} />
              <span>Вернуть в инбокс</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
