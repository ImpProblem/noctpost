import type { Message } from "../types";

const MONTHS = [
  "янв",
  "фев",
  "мар",
  "апр",
  "мая",
  "июн",
  "июл",
  "авг",
  "сен",
  "окт",
  "ноя",
  "дек",
];

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Compact time for list rows: 09:41 / Вчера / 8 дек / 12.08.25 */
export function formatListDate(ms: number): string {
  if (!ms) return "";
  const date = new Date(ms);
  const now = new Date();
  const dayDiff = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (dayDiff <= 0) {
    return date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  }
  if (dayDiff === 1) return "Вчера";
  if (dayDiff < 7) return date.toLocaleDateString("ru-RU", { weekday: "short" });
  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getDate()} ${MONTHS[date.getMonth()]}`;
  }
  return date.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "2-digit" });
}

/** Full timestamp for the reading pane. */
export function formatFullDate(ms: number): string {
  if (!ms) return "";
  return new Date(ms).toLocaleString("ru-RU", {
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function initials(name: string, email: string): string {
  const source = name.trim() || email;
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

const AVATAR_COLORS = [
  "#c9b6ff",
  "#a8e6cf",
  "#ffd3a5",
  "#a5d8ff",
  "#ffb3c1",
  "#d0f0a8",
  "#f7c9e8",
  "#bfe0ff",
];

export function avatarColor(email: string): string {
  let hash = 0;
  for (let i = 0; i < email.length; i++) {
    hash = (hash * 31 + email.charCodeAt(i)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

export function displayName(person: { name: string; email: string }): string {
  return person.name?.trim() || person.email.split("@")[0];
}

/** "сегодня в 15:00", "завтра в 09:00", "12 дек в 10:00" */
export function formatSnooze(ms: number): string {
  const date = new Date(ms);
  const now = new Date();
  const time = date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  const dayDiff = Math.round((startOfDay(date) - startOfDay(now)) / 86_400_000);
  if (dayDiff === 0) return `сегодня в ${time}`;
  if (dayDiff === 1) return `завтра в ${time}`;
  return `${date.getDate()} ${MONTHS[date.getMonth()]} в ${time}`;
}

/** "Алина, Максим" or "Алина +3" for the reader header. */
export function participantLine(
  people: Array<{ name: string; email: string }>,
  max = 3,
): string {
  const names = Array.from(new Set(people.map((p) => displayName(p))));
  if (names.length <= max) return names.join(", ");
  return `${names.slice(0, max - 1).join(", ")} +${names.length - max + 1}`;
}

/** "Re: X" only when the subject is not already a reply. */
export function withPrefix(subject: string, prefix: string): string {
  return /^(re|fwd?|aw|sv)\s*:/i.test(subject.trim()) ? subject : `${prefix}${subject}`;
}

export function splitAddresses(raw: string): string[] {
  return raw
    .split(/[;,\s]+/)
    .map((part) => part.trim())
    .filter((part) => part.includes("@"));
}

export function quoteBody(message: Message): string {
  const header = `${displayName(message.from)} <${message.from.email}> писал(а):`;
  const quoted = message.bodyText
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  return `\n\n${header}\n${quoted}`;
}

export function forwardBlock(message: Message): string {
  const recipients = message.to.map((person) => person.email).join(", ");
  return `\n\n---------- Пересланное письмо ----------\nОт: ${displayName(message.from)} <${message.from.email}>\nДата: ${formatFullDate(message.date)}\nКому: ${recipients}\nТема: ${message.subject}\n\n${message.bodyText}`;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}
