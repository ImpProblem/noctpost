import demo from "../../data/demo.json";
import type {
  Account,
  AccountViewCount,
  Bootstrap,
  ContactMessage,
  Folder,
  FolderKind,
  Message,
  NewAccountInput,
  NewRule,
  OutgoingMessage,
  Person,
  PersonSuggestion,
  Rule,
  SearchHit,
  ThreadDetail,
  ThreadFilter,
  ThreadSummary,
} from "../types";

interface DemoMessage {
  id: string;
  threadId: string;
  accountId: string;
  from: Person;
  to?: Person[];
  cc?: Person[];
  subject: string;
  bodyText: string;
  bodyHtml?: string | null;
  date: string;
  unread?: boolean;
  hasAttachments?: boolean;
}

interface DemoThread {
  id: string;
  accountId: string;
  folderId: string;
  subject: string;
  snippet: string;
  participants: Person[];
  labels?: string[];
  starred?: boolean;
}

const accounts: Account[] = (demo.accounts as Array<{
  id: string;
  name: string;
  provider: string;
  email: string;
  color: string;
}>).map((a) => ({
  ...a,
  username: a.email,
  imapHost: "",
  imapPort: 993,
  imapSecurity: "tls",
  smtpHost: "",
  smtpPort: 465,
  smtpSecurity: "tls",
  lastSyncAt: 0,
}));
const folders: Folder[] = (demo.folders as unknown as Array<Omit<Folder, "unread" | "total">>).map(
  (f) => ({ ...f, unread: 0, total: 0 }),
);
const threads = demo.threads as unknown as DemoThread[];
const messages = demo.messages as unknown as DemoMessage[];

const readMap = new Map<string, boolean>();
const threadOverrides = new Map<
  string,
  { folderId?: string; starred?: boolean; archived?: boolean; trashed?: boolean }
>();
const snoozeMap = new Map<string, number>();
const mockRules: Rule[] = [];

function messagesOf(threadId: string): DemoMessage[] {
  return messages.filter((m) => m.threadId === threadId).sort((a, b) => dateMs(a.date) - dateMs(b.date));
}

function dateMs(value: string): number {
  return Date.parse(value);
}

function isUnread(message: DemoMessage, threadId: string): boolean {
  const override = readMap.get(threadId);
  if (override === true) return false;
  if (override === false) return true;
  return message.unread === true;
}

function folderOf(id: string): Folder | undefined {
  return folders.find((f) => f.id === id);
}

function toSummary(thread: DemoThread): ThreadSummary {
  const msgs = messagesOf(thread.id);
  const folder = folderOf(threadOverrides.get(thread.id)?.folderId ?? thread.folderId);
  const account = accounts.find((a) => a.id === thread.accountId);
  const unread = msgs.some((m) => isUnread(m, thread.id));
  return {
    id: thread.id,
    accountId: thread.accountId,
    accountColor: account?.color ?? "#888",
    folderId: folder?.id ?? thread.folderId,
    folderKind: (folder?.kind ?? "inbox") as FolderKind,
    subject: thread.subject,
    snippet: thread.snippet,
    participants: thread.participants,
    labels: thread.labels ?? [],
    lastMessageAt: Math.max(0, ...msgs.map((m) => dateMs(m.date))),
    unread,
    starred: threadOverrides.get(thread.id)?.starred ?? thread.starred ?? false,
    hasAttachments: msgs.some((m) => m.hasAttachments),
    messageCount: msgs.length,
    snoozedUntil: snoozeMap.get(thread.id) ?? 0,
    archived: threadOverrides.get(thread.id)?.archived ?? false,
    trashed: threadOverrides.get(thread.id)?.trashed ?? false,
  };
}

function matchesView(summary: ThreadSummary, view: string): boolean {
  const snoozed = summary.snoozedUntil > Date.now();
  const { archived, trashed } = summary;

  if (view === "snoozed") return snoozed && !trashed;
  if (view === "archive") return (archived || summary.folderKind === "archive") && !trashed;
  if (view === "trash") return trashed || summary.folderKind === "trash";
  if (trashed) return false;
  if (snoozed) return false;

  switch (view) {
    case "unified":
      return summary.folderKind === "inbox" && !archived;
    case "starred":
      return summary.starred && summary.folderKind !== "trash";
    case "sent":
      return summary.folderKind === "sent";
    case "drafts":
      return summary.folderKind === "drafts";
    case "archive":
      return summary.folderKind === "archive";
    case "trash":
      return summary.folderKind === "trash";
    case "spam":
      return summary.folderKind === "spam";
    case "all":
      return true;
    default:
      return summary.folderId === view;
  }
}

function bootstrap(): Bootstrap {
  const all = threads.map(toSummary);
  const withCounts = folders.map((f) => {
    const items = all.filter((t) => t.folderId === f.id);
    return { ...f, total: items.length, unread: items.filter((t) => t.unread).length };
  });

  const accountViews: AccountViewCount[] = [];
  for (const account of accounts) {
    for (const view of ["starred", "snoozed", "drafts", "sent", "spam", "archive", "trash"]) {
      const items = all.filter((t) => t.accountId === account.id && matchesView(t, view));
      accountViews.push({
        accountId: account.id,
        view,
        unread: items.filter((t) => t.unread).length,
        total: items.length,
      });
    }
  }

  return {
    accounts,
    folders: withCounts,
    snoozed: all.filter((t) => t.snoozedUntil > Date.now()).length,
    accountViews,
  };
}

function listThreads(filter: ThreadFilter): ThreadSummary[] {
  return threads
    .map(toSummary)
    .filter((t) => {
      if (filter.view !== "unified") return matchesView(t, filter.view);
      if (t.trashed || t.snoozedUntil > Date.now()) return false;
      if (filter.hideArchived) {
        return t.folderKind === "inbox" && !t.archived;
      }
      return t.folderKind === "inbox" || t.folderKind === "archive";
    })
    .filter((t) => !filter.accountId || t.accountId === filter.accountId)
    .filter((t) => !filter.unreadOnly || t.unread)
    .filter((t) => !filter.starredOnly || t.starred)
    .sort((a, b) => b.lastMessageAt - a.lastMessageAt)
    .slice(filter.offset ?? 0, (filter.offset ?? 0) + (filter.limit || 200));
}

function getThread(threadId: string): ThreadDetail | null {
  const thread = threads.find((t) => t.id === threadId);
  if (!thread) return null;
  const summary = toSummary(thread);
  const detail: Message[] = messagesOf(threadId).map((m) => ({
    id: m.id,
    threadId: m.threadId,
    accountId: m.accountId,
    from: m.from,
    to: m.to ?? [],
    cc: m.cc ?? [],
    subject: m.subject,
    bodyText: m.bodyText,
    bodyHtml: m.bodyHtml ?? null,
    date: dateMs(m.date),
    unread: isUnread(m, threadId),
    hasAttachments: m.hasAttachments ?? false,
    attachments: (m.hasAttachments ?? false)
      ? [
          {
            id: `mock-att-${m.id}`,
            filename: "договор.pdf",
            mime: "application/pdf",
            size: 184320,
          },
        ]
      : [],
  }));
  return { thread: summary, messages: detail };
}

function getThreadHeaders(threadId: string): ThreadDetail | null {
  const detail = getThread(threadId);
  if (!detail) return null;
  return {
    ...detail,
    messages: detail.messages.map((message) => ({
      ...message,
      bodyText: "",
      bodyHtml: null,
      bodyLoaded: false,
    })),
  };
}

function getMessageBodies(ids: string[]) {
  return ids
    .map((id) => {
      const message = messages.find((item) => item.id === id);
      return message
        ? { id, bodyText: message.bodyText, bodyHtml: message.bodyHtml ?? null }
        : null;
    })
    .filter((item): item is { id: string; bodyText: string; bodyHtml: string | null } =>
      Boolean(item),
    );
}

function listContactMessages(
  email: string,
  direction: string,
  limit: number,
): ContactMessage[] {
  const target = email.trim().toLowerCase();
  if (!target) return [];
  const own = new Set(accounts.map((account) => account.email.toLowerCase()));
  return messages
    .filter((message) => {
      if (direction === "sent") {
        if (!own.has(message.from.email.toLowerCase())) return false;
        return [...(message.to ?? []), ...(message.cc ?? [])].some(
          (person) => person.email.toLowerCase() === target,
        );
      }
      return message.from.email.toLowerCase() === target;
    })
    .sort((a, b) => dateMs(b.date) - dateMs(a.date))
    .slice(0, limit)
    .map((message) => ({
      threadId: message.threadId,
      messageId: message.id,
      subject: message.subject,
      snippet: message.bodyText.replace(/\s+/g, " ").slice(0, 180),
      date: dateMs(message.date),
      unread: isUnread(message, message.threadId),
    }));
}

function search(query: string, limit: number): SearchHit[] {  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const hits: SearchHit[] = [];
  for (const m of messages) {
    const haystack = `${m.subject}\n${m.bodyText}\n${m.from.name} ${m.from.email}`.toLowerCase();
    const at = haystack.indexOf(needle);
    if (at < 0) continue;
    const body = m.bodyText.replace(/\s+/g, " ");
    const bodyAt = body.toLowerCase().indexOf(needle);
    const snippet =
      bodyAt < 0
        ? body.slice(0, 120)
        : `…${body.slice(Math.max(0, bodyAt - 50), bodyAt + 90)}…`;
    hits.push({
      threadId: m.threadId,
      messageId: m.id,
      subject: m.subject,
      sender: m.from.name,
      snippet,
      date: dateMs(m.date),
    });
  }
  return hits.sort((a, b) => b.date - a.date).slice(0, limit);
}

function moveThread(threadId: string, targetKind: string) {
  const thread = threads.find((t) => t.id === threadId);
  if (!thread) return;
  const current = threadOverrides.get(threadId) ?? {};

  // Archive and trash are local flags, mirroring the Rust core.
  if (targetKind === "archive") {
    threadOverrides.set(threadId, { ...current, archived: true, trashed: false });
    return;
  }
  if (targetKind === "trash") {
    threadOverrides.set(threadId, { ...current, trashed: true, archived: false });
    return;
  }
  if (targetKind === "inbox") {
    const currentFolder = folderOf(current.folderId ?? thread.folderId);
    const inbox = folders.find(
      (f) => f.accountId === thread.accountId && f.kind === "inbox",
    );
    threadOverrides.set(threadId, {
      ...current,
      archived: false,
      trashed: false,
      ...(currentFolder?.kind === "archive" && inbox ? { folderId: inbox.id } : {}),
    });
    return;
  }

  const target = folders.find((f) => f.accountId === thread.accountId && f.kind === targetKind);
  if (!target) return;
  threadOverrides.set(threadId, { ...current, folderId: target.id });
}

export function mockInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const a = (args ?? {}) as Record<string, unknown>;
  let result: unknown;
  switch (cmd) {
    case "bootstrap":
      result = bootstrap();
      break;
    case "list_threads":
      result = listThreads(a.filter as ThreadFilter);
      break;
    case "get_thread":
      result = getThread(a.threadId as string);
      break;
    case "get_thread_headers":
      result = getThreadHeaders(a.threadId as string);
      break;
    case "get_message_bodies":
      result = getMessageBodies(a.ids as string[]);
      break;
    case "search_mail":
      result = search(a.query as string, (a.limit as number) ?? 60);
      break;
    case "set_thread_read": {
      const id = a.threadId as string;
      readMap.set(id, a.read as boolean);
      result = null;
      break;
    }
    case "set_threads_read": {
      for (const id of a.threadIds as string[]) readMap.set(id, a.read as boolean);
      result = null;
      break;
    }
    case "star_threads": {
      const starred = a.starred as boolean;
      for (const id of a.threadIds as string[]) {
        const current = threadOverrides.get(id) ?? {};
        threadOverrides.set(id, { ...current, starred });
      }
      result = null;
      break;
    }
    case "move_threads":
      for (const id of a.threadIds as string[]) moveThread(id, a.targetKind as string);
      result = null;
      break;
    case "restore_threads": {
      for (const id of a.threadIds as string[]) {
        const current = threadOverrides.get(id) ?? {};
        threadOverrides.set(id, { ...current, archived: false, trashed: false });
      }
      result = null;
      break;
    }
    case "restore_threads_exact": {
      for (const state of a.states as Array<{
        threadId: string;
        archived: boolean;
        trashed: boolean;
      }>) {
        const current = threadOverrides.get(state.threadId) ?? {};
        threadOverrides.set(state.threadId, {
          ...current,
          archived: state.archived,
          trashed: state.trashed,
        });
      }
      result = null;
      break;
    }
    case "snooze_threads":
      for (const id of a.threadIds as string[]) snoozeMap.set(id, a.until as number);
      result = null;
      break;
    case "unsnooze_threads":
      for (const id of a.threadIds as string[]) snoozeMap.delete(id);
      result = null;
      break;
    case "suggest_people": {
      const query = String(a.query ?? "").trim().toLowerCase();
      const people = new Map<string, PersonSuggestion>();
      const add = (person: Person, sent: boolean, date: number) => {
        if (!person.email) return;
        const current =
          people.get(person.email) ??
          ({ email: person.email, name: "", sent: 0, received: 0, lastSeen: 0 } as PersonSuggestion);
        if (person.name && !current.name) current.name = person.name;
        if (sent) current.sent += 1;
        else current.received += 1;
        current.lastSeen = Math.max(current.lastSeen, date);
        people.set(person.email, current);
      };
      const own = new Set(accounts.map((account) => account.email.toLowerCase()));
      for (const message of messages) {
        const date = dateMs(message.date);
        if (own.has(message.from.email.toLowerCase())) {
          for (const person of message.to ?? []) add(person, true, date);
          for (const person of message.cc ?? []) add(person, true, date);
        } else {
          add(message.from, false, date);
        }
      }
      const all = Array.from(people.values());
      const filtered = query
        ? all.filter(
            (p) =>
              p.email.toLowerCase().includes(query) ||
              p.name.toLowerCase().includes(query),
          )
        : all;
      result = filtered
        .sort((x, y) => y.sent * 2 + y.received - (x.sent * 2 + x.received))
        .slice(0, (a.limit as number) ?? 100);
      break;
    }
    case "list_contact_messages":
      result = listContactMessages(
        a.email as string,
        a.direction as string,
        (a.limit as number) ?? 200,
      );
      break;
    case "list_rules":
      result = mockRules.map((rule) => ({ ...rule }));
      break;
    case "add_rule": {
      const input = a.input as NewRule;
      const rule: Rule = {
        id: `rule-${Date.now()}`,
        accountId: input.accountId ?? null,
        name: input.name,
        field: input.field as Rule["field"],
        value: input.value,
        action: input.action as Rule["action"],
        enabled: true,
        position: mockRules.length + 1,
      };
      mockRules.push(rule);
      result = rule;
      break;
    }
    case "set_rule_enabled": {
      const rule = mockRules.find((item) => item.id === a.ruleId);
      if (rule) rule.enabled = a.enabled as boolean;
      result = null;
      break;
    }
    case "delete_rule": {
      const index = mockRules.findIndex((item) => item.id === a.ruleId);
      if (index >= 0) mockRules.splice(index, 1);
      result = null;
      break;
    }
    case "send_message": {
      const input = a.input as OutgoingMessage;
      const account = accounts.find((acc) => acc.id === input.accountId) ?? accounts[0];
      const sentFolder =
        folders.find((f) => f.accountId === account.id && f.kind === "sent")?.id ??
        folders.find((f) => f.kind === "sent")?.id ??
        folders[0]?.id;
      const threadId = input.threadId ?? `th-sent-${Date.now()}`;

      if (!input.threadId) {
        threads.push({
          id: threadId,
          accountId: account.id,
          folderId: sentFolder,
          subject: input.subject,
          snippet: input.body.slice(0, 120),
          participants: [{ name: account.name, email: account.email }],
          labels: [],
        });
      }

      messages.push({
        id: `sent-${Date.now()}`,
        threadId,
        accountId: account.id,
        from: { name: account.name, email: account.email },
        to: input.to.map((email) => ({ name: "", email })),
        cc: (input.cc ?? []).map((email) => ({ name: "", email })),
        subject: input.subject,
        bodyText: input.body,
        date: new Date().toISOString(),
        unread: false,
        hasAttachments: false,
      });
      result = threadId;
      break;
    }
    case "toggle_star": {
      const id = a.threadId as string;
      const thread = threads.find((t) => t.id === id);
      const current = threadOverrides.get(id) ?? {};
      const next = !(current.starred ?? thread?.starred ?? false);
      threadOverrides.set(id, { ...current, starred: next });
      result = next;
      break;
    }
    case "move_thread":
      moveThread(a.threadId as string, a.targetKind as string);
      result = null;
      break;
    case "unread_total":
      result = threads
        .map(toSummary)
        .filter((t) => t.folderKind === "inbox")
        .filter((t) => t.unread).length;
      break;
    case "remove_account": {
      const index = accounts.findIndex((account) => account.id === a.accountId);
      if (index >= 0) accounts.splice(index, 1);
      result = null;
      break;
    }
    case "gmail_auth":
      return Promise.reject(new Error("Gmail OAuth доступен только в приложении"));
    case "add_account": {
      const input = a.input as NewAccountInput;
      const account: Account = {
        id: `acc-${Date.now()}`,
        name: input.name,
        provider: "imap",
        email: input.email,
        color: "#f472b6",
        username: input.username || input.email,
        imapHost: input.imapHost,
        imapPort: input.imapPort,
        imapSecurity: input.imapSecurity,
        smtpHost: input.smtpHost,
        smtpPort: input.smtpPort,
        smtpSecurity: input.smtpSecurity,
        lastSyncAt: Date.now(),
      };
      accounts.push(account);
      result = account;
      break;
    }
    case "set_account_password":
      result = null;
      break;
    case "update_account": {
      const account = accounts.find((item) => item.id === a.accountId);
      const input = a.input as {
        name: string;
        username?: string;
        imapHost: string;
        imapPort: number;
        smtpHost: string;
        smtpPort: number;
      };
      if (!account) throw new Error("аккаунт не найден");
      account.name = input.name;
      account.username = input.username || account.email;
      account.imapHost = input.imapHost;
      account.imapPort = input.imapPort;
      account.smtpHost = input.smtpHost;
      account.smtpPort = input.smtpPort;
      result = account;
      break;
    }
    case "sync_all":
      result = [];
      break;
    case "sync_account":
      result = {
        accountId: a.accountId,
        email: accounts.find((acc) => acc.id === a.accountId)?.email ?? "",
        fetched: 0,
        inboxTotal: 0,
        folders: 0,
        error: null,
      };
      break;
    case "restart_app":
      result = null;
      break;
    case "install_update_now":
      result = null;
      break;
    case "open_external":
      result = null;
      break;
    case "set_sync_interval":
      result = null;
      break;
    case "save_draft":
    case "delete_draft":
    case "unsubscribe_one_click":
      result = null;
      break;
    case "copy_to_clipboard":
      (globalThis as { __noctCopied?: string }).__noctCopied = a.text as string;
      result = null;
      break;
    case "import_dev_secrets":
      result = 0;
      break;
    default:
      return Promise.reject(new Error(`mock: unknown command ${cmd}`));
  }
  return Promise.resolve(result as T);
}
