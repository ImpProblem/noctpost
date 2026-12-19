import { create } from "zustand";
import { api } from "../lib/api";
import { checkForUpdate, downloadUpdate, installDownloaded } from "../lib/updater";
import { loadSignature } from "../lib/signature";
import { openExternal } from "../lib/open";
import { parseUnsubscribe } from "../lib/unsubscribe";
import { extractVerificationCode } from "../lib/otp";
import {
  formatSnooze,
  forwardBlock,
  quoteBody,
  splitAddresses,
  withPrefix,
} from "../lib/format";
import type {
  Account,
  AccountViewCount,
  Folder,
  Message,
  MessageBody,
  NewRule,
  PersonSuggestion,
  Rule,
  ThreadDetail,
  ThreadSummary,
} from "../types";

export type ComposeMode = "new" | "reply" | "replyAll" | "forward";

export interface ComposerDraft {
  mode: ComposeMode;
  accountId: string;
  threadId?: string;
  /// Stable id shared with the server-side draft (X-Noct-Draft).
  draftId?: string;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
  sending: boolean;
  error?: string;
  attachments: { path: string; name: string }[];
  /** User already saw the "mentioned an attachment" confirmation. */
  attachmentWarned?: boolean;
}

export interface Toast {
  id: number;
  text: string;
  duration: number;
  actionLabel?: string;
  action?: () => void;
}

export type BulkAction = "read" | "unread" | "star" | "archive" | "inbox" | "trash";

/** A thread is archived by its local flag or by living in a provider archive folder. */
export function threadArchived(
  thread: Pick<ThreadSummary, "archived" | "folderKind"> | null | undefined,
): boolean {
  return Boolean(thread && (thread.archived || thread.folderKind === "archive"));
}

export interface ContextMenuItem {
  label?: string;
  icon?: string;
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  separator?: boolean;
  run?: () => void;
}

interface MailState {
  ready: boolean;
  accounts: Account[];
  folders: Folder[];
  view: string;
  accountId: string | null;
  unreadOnly: boolean;
  starredOnly: boolean;
  hideArchived: boolean;
  threads: ThreadSummary[];
  selectedId: string | null;
  detail: ThreadDetail | null;
  detailLoading: boolean;
  /** Threads open as reader tabs, in strip order. */
  openTabs: string[];
  tabTitles: Record<string, string>;
  /** Rows currently playing the archive slide-out. */
  archivingIds: string[];
  /** Multi-selection in list order, independent from the open thread. */
  selection: string[];
  /** Where a Shift-range starts. */
  selectionAnchor: string | null;
  paletteOpen: boolean;
  addOpen: boolean;
  syncing: boolean;
  snoozedCount: number;
  accountViews: AccountViewCount[];
  snoozeOpen: boolean;
  snoozeTargets: string[];
  settingsOpen: boolean;
  openSettings: () => void;
  closeSettings: () => void;
  removeAccount: (id: string) => Promise<void>;
  setAccountPassword: (id: string, password: string) => Promise<string | null>;
  updateAccount: (
    id: string,
    input: {
      name: string;
      username?: string;
      imapHost: string;
      imapPort: number;
      smtpHost: string;
      smtpPort: number;
      password?: string;
    },
  ) => Promise<string | null>;
  reconnectGmail: () => Promise<void>;
  rules: Rule[];
  rulesOpen: boolean;
  openRules: () => Promise<void>;
  closeRules: () => void;
  loadRules: () => Promise<void>;
  addRule: (input: NewRule) => Promise<void>;
  toggleRule: (id: string, enabled: boolean) => Promise<void>;
  removeRule: (id: string) => Promise<void>;
  composer: ComposerDraft | null;
  composerMinimized: boolean;
  composerCloseConfirm: boolean;
  requestCloseComposer: () => void;
  cancelCloseComposer: () => void;
  confirmCloseComposer: () => void;
  saveAndCloseComposer: () => void;
  setComposerMinimized: (minimized: boolean) => void;
  openComposer: (
    mode: ComposeMode,
    threadId?: string,
    prefill?: { to?: string; skipSavedDraft?: boolean },
  ) => Promise<void>;
  updateComposer: (patch: Partial<ComposerDraft>) => void;
  closeComposer: () => void;
  sendComposer: () => Promise<void>;
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  /** Left panel shows mail navigation or the address book. */
  workspaceTab: "mail" | "contacts";
  setWorkspaceTab: (tab: "mail" | "contacts") => void;
  contacts: PersonSuggestion[];
  contactsLoading: boolean;
  contactQuery: string;
  contactEmail: string | null;
  loadContacts: (query?: string) => Promise<void>;
  selectContact: (email: string | null) => void;
  /** Account that needs a password after an auth/missing-secret failure. */
  passwordPrompt: { accountId: string; email: string } | null;
  accountDelete: string | null;
  requestAccountDelete: (accountId: string) => void;
  cancelAccountDelete: () => void;
  closePasswordPrompt: () => void;
  /** Senders whose remote images load without the per-message click. */
  trustedSenders: string[];
  trustSender: (email: string) => void;
  untrustSender: (email: string) => void;
  notificationsEnabled: boolean;
  setNotifications: (enabled: boolean) => void;
  soundEnabled: boolean;
  setSound: (enabled: boolean) => void;
  /** Copy one-time codes from fresh verification mail to the clipboard. */
  autoCopyCodes: boolean;
  setAutoCopyCodes: (enabled: boolean) => void;
  /** Messages whose one-click unsubscribe already succeeded. */
  unsubscribedIds: string[];
  backgroundEnabled: boolean;
  setBackground: (enabled: boolean) => void;
  /** Background mail check interval in minutes; 0 = manual only. */
  syncMinutes: number;
  setSyncMinutes: (minutes: number) => void;
  contextMenu: { x: number; y: number; items: ContextMenuItem[] } | null;
  openContextMenu: (x: number, y: number, items: ContextMenuItem[]) => void;
  closeContextMenu: () => void;
  trash: (id: string) => Promise<void>;
  syncAccount: (id: string) => Promise<void>;
  updateVersion: string | null;
  updateStatus: "idle" | "checking" | "available" | "downloading" | "ready" | "installing" | "error";
  updateProgress: number | null;
  updateError: string | null;
  checkUpdate: (silent?: boolean) => Promise<void>;
  downloadUpdate: () => Promise<void>;
  installUpdate: () => Promise<void>;
  openSnooze: (ids?: string[]) => void;
  closeSnooze: () => void;
  applySnooze: (until: number) => Promise<void>;
  unsnoozeNow: (ids?: string[]) => Promise<void>;
  toasts: Toast[];
  init: () => Promise<void>;
  reload: () => Promise<void>;
  sync: () => Promise<void>;
  importDevSecrets: () => Promise<void>;
  setAddOpen: (open: boolean) => void;
  setView: (view: string, accountId?: string | null) => Promise<void>;
  setFilters: (patch: Partial<Pick<MailState, "unreadOnly" | "starredOnly">>) => Promise<void>;
  setHideArchived: (hide: boolean) => Promise<void>;
  select: (id: string | null) => Promise<void>;
  openTab: (id?: string) => Promise<void>;
  closeTab: (id?: string) => Promise<void>;
  clickThread: (id: string, mode: "single" | "toggle" | "range") => Promise<void>;
  selectAll: () => void;
  clearSelection: () => void;
  extendSelection: (delta: number) => Promise<void>;
  bulk: (action: BulkAction) => Promise<void>;
  openThread: (id: string) => Promise<void>;
  toggleRead: (id: string) => Promise<void>;
  undoLast: () => Promise<void>;
  toggleStar: (id: string) => Promise<void>;
  archive: (id: string) => Promise<void>;
  unarchive: (id: string) => Promise<void>;
  loadMessageBodies: (ids: string[]) => void;
  unsubscribeFrom: (message: Message) => Promise<void>;
  step: (delta: number) => void;
  setPaletteOpen: (open: boolean) => void;
  pushToast: (text: string) => void;
  pushToastAction: (text: string, label: string, run: () => void, duration?: number) => void;
  dismissToast: (id: number) => void;
  undoSeconds: number;
  setUndoSeconds: (seconds: number) => void;
  rowActions: boolean;
  setRowActions: (enabled: boolean) => void;
  swipeLeft: SwipeAction;
  swipeRight: SwipeAction;
  setSwipeAction: (side: "left" | "right", action: SwipeAction) => void;
}

export type SwipeAction = "none" | "archive" | "trash" | "read" | "star" | "snooze";

let toastSeq = 0;

const DRAFT_KEY = "noct.draft";
const TRUSTED_KEY = "noct.trusted";
const UNDO_SECONDS_KEY = "noct.undoSeconds";
const DEFAULT_UNDO_SECONDS = 5;
const ROW_ACTIONS_KEY = "noct.rowActions";
const SWIPE_LEFT_KEY = "noct.swipeLeft";
const SWIPE_RIGHT_KEY = "noct.swipeRight";
const TABS_KEY = "noct.tabs";
const UNSUBSCRIBED_KEY = "noct.unsubscribed";
const detailCache = new Map<string, ThreadDetail>();
const detailPrefetching = new Set<string>();

type UndoKind = "archive" | "trash" | "read" | "star" | "selection";

interface UndoEntry {
  id: number;
  kind: UndoKind;
  threadIds: string[];
  /// For read/star: previous per-thread value (wasUnread / wasStarred).
  previous: Record<string, boolean>;
  /// For archive/trash: the exact flags to put back on undo.
  flags: Record<string, { archived: boolean; trashed: boolean }>;
  /// For selection: the list selection that Escape cleared.
  selection?: { ids: string[]; anchor: string | null; selectedId: string | null };
  expiresAt: number;
}

let undoStack: UndoEntry[] = [];
let undoSeq = 0;
let contactsSeq = 0;
let composeSeq = 0;

/// Last seen timestamp per thread and a promise chain so a code scan never
/// interleaves with another scan or overwrites a newer code with an older one.
const seenThreadTimes = new Map<string, number>();
let codeScanChain: Promise<void> = Promise.resolve();
let lastCopiedCode: { code: string; at: number } | null = null;

let draftDebounce: number | undefined;
let pendingDraft: ComposerDraft | null | undefined;

function persistDraft(draft: ComposerDraft | null) {
  if (draftDebounce !== undefined) {
    window.clearTimeout(draftDebounce);
    draftDebounce = undefined;
  }
  pendingDraft = undefined;
  try {
    if (draft) {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, sending: false }));
    } else {
      localStorage.removeItem(DRAFT_KEY);
    }
  } catch {
    // private mode, ignore
  }
}

/// Typing should not hit localStorage on every key; remember the draft and
/// write it after a short pause. Explicit open/close/send still persist now.
function schedulePersistDraft(draft: ComposerDraft | null) {
  pendingDraft = draft;
  if (draftDebounce !== undefined) window.clearTimeout(draftDebounce);
  draftDebounce = window.setTimeout(() => {
    draftDebounce = undefined;
    const value = pendingDraft;
    pendingDraft = undefined;
    if (value !== undefined) persistDraft(value);
  }, 350);
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    if (pendingDraft !== undefined) persistDraft(pendingDraft);
  });
}

function newDraftId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `d-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function draftHasContent(draft: ComposerDraft): boolean {
  return (
    [draft.to, draft.cc, draft.bcc, draft.subject, draft.body].some(
      (value) => value.trim().length > 0,
    ) || draft.attachments.length > 0
  );
}

/// Server-side drafts go through one promise chain so an autosave can never
/// land after the delete that replaced it, and two saves cannot race.
let serverDraftTimer: number | undefined;
let serverDraftChain: Promise<void> = Promise.resolve();
let lastDraftErrorAt = 0;
let readRefreshTimer: number | undefined;
let bodyQueue: string[] = [];
let bodyQueued = new Set<string>();
let bodyTimer: number | undefined;

function enqueueMessageBodies(ids: string[]) {
  for (const id of ids) {
    if (!bodyQueued.has(id)) {
      bodyQueued.add(id);
      bodyQueue.push(id);
    }
  }
  if (bodyQueue.length === 0 || bodyTimer !== undefined) return;
  bodyTimer = window.setTimeout(() => {
    bodyTimer = undefined;
    const batch = bodyQueue;
    bodyQueue = [];
    bodyQueued = new Set();
    void (async () => {
      try {
        const bodies = await api.getMessageBodies(batch);
        const map = new Map(bodies.map((body) => [body.id, body]));
        useMail.setState((state) => {
          if (!state.detail) return {};
          const detail = {
            ...state.detail,
            messages: state.detail.messages.map((message) => {
              const body = map.get(message.id);
              return body
                ? {
                    ...message,
                    bodyText: body.bodyText,
                    bodyHtml: body.bodyHtml,
                    bodyLoaded: true,
                  }
                : message;
            }),
          };
          detailCache.set(detail.thread.id, detail);
          return { detail };
        });
      } catch {
        // Leave the placeholder in place; reopening the thread retries.
      }
    })();
  }, 30);
}

function enqueueServerDraft(task: () => Promise<void>) {
  serverDraftChain = serverDraftChain.then(task, task).catch(() => undefined);
}

async function pushDraftToServer(draft: ComposerDraft): Promise<void> {
  if (!draft.draftId || !draftHasContent(draft)) return;
  try {
    await api.saveDraft(draft.accountId, draft.draftId, {
      accountId: draft.accountId,
      to: splitAddresses(draft.to),
      cc: splitAddresses(draft.cc),
      bcc: splitAddresses(draft.bcc),
      subject: draft.subject,
      body: draft.body,
      threadId: draft.threadId,
      attachments: draft.attachments.map((attachment) => attachment.path),
    });
    if (useMail.getState().view === "drafts") void useMail.getState().reload();
  } catch {
    // Best effort: the local copy in localStorage still has the text. Warn
    // once in a while so a broken server draft does not stay invisible.
    const now = Date.now();
    if (now - lastDraftErrorAt > 30000) {
      lastDraftErrorAt = now;
      useMail.getState().pushToast("Черновик не сохранился на сервере");
    }
  }
}

function snapshotDraft(draft: ComposerDraft): ComposerDraft {
  return { ...draft, attachments: draft.attachments.map((item) => ({ ...item })) };
}

function scheduleServerDraft(draft: ComposerDraft | null) {
  if (!draft?.draftId || !draftHasContent(draft)) return;
  if (serverDraftTimer !== undefined) window.clearTimeout(serverDraftTimer);
  const snapshot = snapshotDraft(draft);
  const draftId = draft.draftId;
  serverDraftTimer = window.setTimeout(() => {
    serverDraftTimer = undefined;
    enqueueServerDraft(async () => {
      // The composer may have been sent or discarded while the timer waited.
      const current = useMail.getState().composer;
      if (!current || current.draftId !== draftId) return;
      await pushDraftToServer(snapshot);
    });
  }, 2200);
}

function flushServerDraftNow(draft: ComposerDraft | null) {
  if (!draft?.draftId || !draftHasContent(draft)) return;
  if (serverDraftTimer !== undefined) {
    window.clearTimeout(serverDraftTimer);
    serverDraftTimer = undefined;
  }
  enqueueServerDraft(() => pushDraftToServer(snapshotDraft(draft)));
}

function deleteServerDraft(accountId: string, draftId?: string) {
  if (!draftId) return;
  if (serverDraftTimer !== undefined) {
    window.clearTimeout(serverDraftTimer);
    serverDraftTimer = undefined;
  }
  enqueueServerDraft(async () => {
    try {
      await api.deleteDraft(accountId, draftId);
      if (useMail.getState().view === "drafts") void useMail.getState().reload();
    } catch {
      // The next autosave or manual cleanup will replace it on the server.
    }
  });
}

const SWIPE_ACTIONS: SwipeAction[] = [
  "none",
  "archive",
  "trash",
  "read",
  "star",
  "snooze",
];

function loadSwipeAction(key: string, fallback: SwipeAction): SwipeAction {
  try {
    const raw = localStorage.getItem(key) as SwipeAction | null;
    if (raw && SWIPE_ACTIONS.includes(raw)) return raw;
  } catch {
    // private mode, ignore
  }
  return fallback;
}

interface SavedTabs {
  tabs: string[];
  active: string | null;
  titles: Record<string, string>;
}

function loadTabs(): SavedTabs {
  try {
    const raw = localStorage.getItem(TABS_KEY);
    if (!raw) return { tabs: [], active: null, titles: {} };
    const parsed = JSON.parse(raw) as Partial<SavedTabs>;
    const tabs = Array.isArray(parsed.tabs)
      ? parsed.tabs.filter((id): id is string => typeof id === "string").slice(0, 12)
      : [];
    const titles: Record<string, string> = {};
    if (parsed.titles && typeof parsed.titles === "object") {
      for (const id of tabs) {
        const title = (parsed.titles as Record<string, unknown>)[id];
        if (typeof title === "string" && title.trim()) titles[id] = title;
      }
    }
    const active =
      typeof parsed.active === "string" && tabs.includes(parsed.active)
        ? parsed.active
        : null;
    return { tabs, active, titles };
  } catch {
    return { tabs: [], active: null, titles: {} };
  }
}

function loadSound(): boolean {
  try {
    return localStorage.getItem("noct.sound") !== "off";
  } catch {
    return true;
  }
}

function loadAutoCopyCodes(): boolean {
  try {
    return localStorage.getItem("noct.copyCodes") !== "off";
  } catch {
    return true;
  }
}

function loadUnsubscribedIds(): string[] {
  try {
    const raw = localStorage.getItem(UNSUBSCRIBED_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((value): value is string => typeof value === "string");
  } catch {
    return [];
  }
}

function persistUnsubscribedIds(ids: string[]) {
  try {
    localStorage.setItem(UNSUBSCRIBED_KEY, JSON.stringify(ids.slice(-500)));
  } catch {
    // private mode, ignore
  }
}

function loadBackground(): boolean {
  try {
    const raw = localStorage.getItem("noct.background");
    if (raw === "on") return true;
    if (raw === "off") return false;
  } catch {
    // private mode, ignore
  }
  return typeof navigator !== "undefined" && /Mac/i.test(navigator.userAgent);
}

function loadSyncMinutes(): number {
  try {
    const raw = localStorage.getItem("noct.syncMinutes");
    if (raw !== null) {
      const value = Number(raw);
      if (Number.isFinite(value) && value >= 0) return Math.min(60, Math.round(value));
    }
  } catch {
    // private mode, ignore
  }
  return 5;
}

function loadRowActions(): boolean {
  try {
    return localStorage.getItem(ROW_ACTIONS_KEY) === "on";
  } catch {
    return false;
  }
}

function loadUndoSeconds(): number {
  try {
    const raw = localStorage.getItem(UNDO_SECONDS_KEY);
    if (raw === null) return DEFAULT_UNDO_SECONDS;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) return DEFAULT_UNDO_SECONDS;
    return Math.min(60, Math.round(value));
  } catch {
    return DEFAULT_UNDO_SECONDS;
  }
}

function loadTrustedSenders(): string[] {
  try {
    const raw = localStorage.getItem(TRUSTED_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((value): value is string => typeof value === "string")
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function persistTrustedSenders(senders: string[]) {
  try {
    localStorage.setItem(TRUSTED_KEY, JSON.stringify(senders));
  } catch {
    // private mode, ignore
  }
}

function loadDraft(): ComposerDraft | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ComposerDraft;
    return { ...parsed, sending: false, attachments: parsed.attachments ?? [] };
  } catch {
    return null;
  }
}

function lettersWord(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return "письмо";
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "письма";
  return "писем";
}

function syncErrorText(error: string): string {
  if (/No matching entry found in secure storage/i.test(error)) {
    return "нет пароля в Keychain";
  }
  return error;
}

function needsPassword(error: string | null | undefined): boolean {
  return /No matching entry found in secure storage|логин IMAP|AUTHENTICATIONFAILED|authentication failed|invalid credentials|LOGIN failed/i.test(
    error ?? "",
  );
}

function archiveDelay(): number {
  return typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ? 0
    : 180;
}

export const useMail = create<MailState>((set, get) => {
  const currentFilter = () => {
    const s = get();
    return {
      accountId: s.accountId,
      view: s.view,
      unreadOnly: s.unreadOnly,
      starredOnly: s.starredOnly,
      hideArchived: s.hideArchived,
      limit: 300,
      offset: 0,
    };
  };

  const pruneSelection = (threads: ThreadSummary[]) => {
    const ids = new Set(threads.map((t) => t.id));
    const selection = get().selection.filter((id) => ids.has(id));
    const anchor = get().selectionAnchor;
    return {
      selection,
      selectionAnchor: anchor && ids.has(anchor) ? anchor : null,
    };
  };

  const loadThreads = async () => {
    const threads = await api.listThreads(currentFilter());
    for (const thread of threads) {
      const cached = detailCache.get(thread.id);
      if (
        cached &&
        (cached.thread.lastMessageAt !== thread.lastMessageAt ||
          cached.thread.trashed !== thread.trashed)
      ) {
        detailCache.delete(thread.id);
      }
    }
    set({ threads, ...pruneSelection(threads) });
    return threads;
  };

  const pushUndo = (
    kind: UndoKind,
    threadIds: string[],
    previous: Record<string, boolean> = {},
    flags: Record<string, { archived: boolean; trashed: boolean }> = {},
    selection?: { ids: string[]; anchor: string | null; selectedId: string | null },
  ): UndoEntry | null => {
    const ttl = Math.max(0, get().undoSeconds) * 1000;
    if (ttl === 0) return null;
    const now = Date.now();
    undoStack = undoStack.filter((entry) => entry.expiresAt > now);
    const entry: UndoEntry = {
      id: ++undoSeq,
      kind,
      threadIds,
      previous,
      flags,
      selection,
      expiresAt: now + ttl,
    };
    undoStack.push(entry);
    return entry;
  };

  const undoEntry = async (entry: UndoEntry) => {
    if (Date.now() > entry.expiresAt) {
      get().pushToast("Время отмены истекло");
      return;
    }
    undoStack = undoStack.filter((item) => item.id !== entry.id);

    try {
      if (entry.kind === "selection") {
        if (entry.selection) {
          set({
            selection: entry.selection.ids,
            selectionAnchor: entry.selection.anchor,
            selectedId: entry.selection.selectedId,
          });
        }
        return;
      }
      if (entry.kind === "archive" || entry.kind === "trash") {
        if (Object.keys(entry.flags).length > 0) {
          await api.restoreThreadsExact(
            Object.entries(entry.flags).map(([threadId, flags]) => ({
              threadId,
              archived: flags.archived,
              trashed: flags.trashed,
            })),
          );
        } else {
          await api.restoreThreads(entry.threadIds);
        }
      } else if (entry.kind === "read") {
        const groups = new Map<boolean, string[]>();
        for (const [id, wasUnread] of Object.entries(entry.previous)) {
          const read = !wasUnread;
          groups.set(read, [...(groups.get(read) ?? []), id]);
        }
        for (const [read, ids] of groups) await api.setThreadsRead(ids, read);
      } else {
        const groups = new Map<boolean, string[]>();
        for (const [id, value] of Object.entries(entry.previous)) {
          groups.set(value, [...(groups.get(value) ?? []), id]);
        }
        for (const [value, ids] of groups) await api.starThreads(ids, value);
      }
      await get().reload();
      get().pushToast("Действие отменено");
    } catch (error) {
      get().pushToast(`Не удалось отменить: ${String(error)}`);
    }
  };

  /// The undo toast lives exactly as long as the undo window; with the delay
  /// set to zero there is nothing to undo, so the plain confirmation stands.
  const pushUndoToast = (text: string, entry: UndoEntry | null) => {
    const remaining = entry ? entry.expiresAt - Date.now() : 0;
    if (!entry || remaining <= 0) {
      get().pushToast(text);
      return;
    }
    get().pushToastAction(text, "Отменить", () => void undoEntry(entry), remaining);
  };

  const scanVerificationCodes = () => {
    codeScanChain = codeScanChain
      .then(async () => {
        let threads: ThreadSummary[];
        try {
          // Look across all folders so a code arriving while the user is in
          // Archive or another account view is still picked up.
          threads = await api.listThreads({
            accountId: null,
            view: "all",
            unreadOnly: false,
            starredOnly: false,
            hideArchived: false,
            limit: 40,
            offset: 0,
          });
        } catch {
          return;
        }
        const now = Date.now();
        const fresh: ThreadSummary[] = [];
        for (const thread of threads) {
          const previous = seenThreadTimes.get(thread.id);
          seenThreadTimes.set(thread.id, Math.max(previous ?? 0, thread.lastMessageAt));
          if (!get().autoCopyCodes || !thread.unread || thread.trashed) continue;
          if (["sent", "drafts", "spam", "trash"].includes(thread.folderKind)) continue;
          const isNew = previous === undefined || thread.lastMessageAt > previous;
          if (!isNew) continue;
          if (now - thread.lastMessageAt > 10 * 60_000) continue;
          fresh.push(thread);
        }
        fresh.sort((a, b) => b.lastMessageAt - a.lastMessageAt);

        for (const thread of fresh) {
          try {
            const detail = await api.getThreadHeaders(thread.id);
            if (!detail || detail.messages.length === 0) continue;
            const newest = detail.messages.reduce((latest, message) =>
              message.date > latest.date ? message : latest,
            );
            const bodies = await api.getMessageBodies([newest.id]);
            const body = bodies.find((item) => item.id === newest.id);
            if (!body) continue;
            const code = extractVerificationCode({
              subject: newest.subject,
              text: body.bodyText,
              html: body.bodyHtml,
            });
            if (!code) continue;
            const copiedAt = Date.now();
            if (
              lastCopiedCode &&
              lastCopiedCode.code === code &&
              copiedAt - lastCopiedCode.at < 60_000
            ) {
              break;
            }
            await api.copyToClipboard(code);
            lastCopiedCode = { code, at: copiedAt };
            get().pushToast(`Код ${code} скопирован`);
            break;
          } catch {
            // Clipboard or body fetch can fail transiently; try next mail.
          }
        }
      })
      .catch(() => undefined);
  };

  const rememberDetail = (detail: ThreadDetail) => {
    detailCache.set(detail.thread.id, detail);
    if (detailCache.size > 40) {
      const oldest = detailCache.keys().next().value as string | undefined;
      if (oldest) detailCache.delete(oldest);
    }
  };

  const attachBodies = (detail: ThreadDetail, bodies: MessageBody[]): ThreadDetail => {
    const map = new Map(bodies.map((body) => [body.id, body]));
    return {
      ...detail,
      messages: detail.messages.map((message) => {
        const body = map.get(message.id);
        return body
          ? {
              ...message,
              bodyText: body.bodyText,
              bodyHtml: body.bodyHtml,
              bodyLoaded: true,
            }
          : message;
      }),
    };
  };

  const fetchThreadDetail = async (
    id: string,
    withBodies: boolean,
  ): Promise<ThreadDetail | null> => {
    const summary = get().threads.find((thread) => thread.id === id);
    // A single IPC for short conversations: no header → body round trip.
    if (withBodies && (summary?.messageCount ?? 0) > 0 && summary!.messageCount <= 3) {
      const full = await api.getThread(id);
      if (!full) return null;
      const ready: ThreadDetail = {
        ...full,
        messages: full.messages.map((message) => ({ ...message, bodyLoaded: true })),
      };
      rememberDetail(ready);
      return ready;
    }
    const headers = await api.getThreadHeaders(id);
    if (!headers) return null;
    const base: ThreadDetail = {
      ...headers,
      messages: headers.messages.map((message) => ({ ...message, bodyLoaded: false })),
    };
    if (withBodies && base.messages.length <= 3) {
      const bodies = await api.getMessageBodies(base.messages.map((message) => message.id));
      const ready = attachBodies(base, bodies);
      rememberDetail(ready);
      return ready;
    }
    rememberDetail(base);
    return base;
  };

  const prefetchNeighbours = (id: string) => {
    const threads = get().threads;
    const index = threads.findIndex((thread) => thread.id === id);
    if (index < 0) return;
    for (const nextIndex of [index + 1, index - 1]) {
      const target = threads[nextIndex];
      if (!target || detailCache.has(target.id) || detailPrefetching.has(target.id)) continue;
      detailPrefetching.add(target.id);
      window.setTimeout(() => {
        if (detailCache.has(target.id)) {
          detailPrefetching.delete(target.id);
          return;
        }
        void fetchThreadDetail(target.id, true)
          .catch(() => undefined)
          .finally(() => detailPrefetching.delete(target.id));
      }, 80);
    }
  };

  const selectSingle = async (id: string) => {
    set({ selection: [], selectionAnchor: id });
    await get().select(id);
  };

  return {
    ready: false,
    accounts: [],
    folders: [],
    view: "unified",
    accountId: null,
    unreadOnly: false,
    starredOnly: false,
    hideArchived: true,
    threads: [],
    selectedId: null,
    detail: null,
    detailLoading: false,
    openTabs: [],
    tabTitles: {},
    archivingIds: [],
    selection: [],
    selectionAnchor: null,
    paletteOpen: false,
    addOpen: false,
    syncing: false,
    snoozedCount: 0,
    accountViews: [],
    snoozeOpen: false,
    snoozeTargets: [],
    settingsOpen: false,
    rules: [],
    rulesOpen: false,
    composer: null,
    composerMinimized: false,
    composerCloseConfirm: false,
    sidebarCollapsed: false,
    workspaceTab: "mail",
    contacts: [],
    contactsLoading: false,
    contactQuery: "",
    contactEmail: null,
    passwordPrompt: null,
    accountDelete: null,
    trustedSenders: loadTrustedSenders(),
    contextMenu: null,
    updateVersion: null,
    updateStatus: "idle",
    updateProgress: null,
    updateError: null,
    notificationsEnabled: (() => {
      try {
        return localStorage.getItem("noct.notify") !== "off";
      } catch {
        return true;
      }
    })(),
    soundEnabled: loadSound(),
    autoCopyCodes: loadAutoCopyCodes(),
    unsubscribedIds: loadUnsubscribedIds(),
    backgroundEnabled: loadBackground(),
    syncMinutes: loadSyncMinutes(),
    undoSeconds: loadUndoSeconds(),
    rowActions: loadRowActions(),
    swipeLeft: loadSwipeAction(SWIPE_LEFT_KEY, "archive"),
    swipeRight: loadSwipeAction(SWIPE_RIGHT_KEY, "read"),
    toasts: [],

    init: async () => {
      // Read this before anything can select a thread and overwrite the
      // persisted strip through the store subscription.
      const savedTabs = loadTabs();
      void api.setSyncInterval(get().syncMinutes * 60).catch(() => {});
      const boot = await api.bootstrap();
      set({
        accounts: boot.accounts,
        folders: boot.folders,
        snoozedCount: boot.snoozed,
        accountViews: boot.accountViews,
      });
      await loadThreads();
      set({
        ready: true,
        sidebarCollapsed: (() => {
          try {
            return localStorage.getItem("noct.sidebar") === "collapsed";
          } catch {
            return false;
          }
        })(),
      });
      if (savedTabs.tabs.length > 0) {
        const titles: Record<string, string> = {};
        for (const id of savedTabs.tabs) titles[id] = savedTabs.titles[id] ?? "Письмо";
        set({ openTabs: savedTabs.tabs, tabTitles: titles });
      }
      // Do not auto-open the first thread: selecting marks it read, and doing
      // that on launch would silently eat the unread badge of fresh mail.
      if (savedTabs.active) await get().select(savedTabs.active);
      scanVerificationCodes();
      if (boot.accounts.some((a) => (a.imapHost || a.provider === "gmail") && a.lastSyncAt === 0))
        void get().sync();
      void get().checkUpdate(true);
    },

    reload: async () => {
      const boot = await api.bootstrap();
      set({
        accounts: boot.accounts,
        folders: boot.folders,
        snoozedCount: boot.snoozed,
        accountViews: boot.accountViews,
      });
      await loadThreads();
      scanVerificationCodes();
    },

    sync: async () => {
      if (get().syncing) return;
      const inboxUnread = () =>
        get()
          .folders.filter((folder) => folder.kind === "inbox")
          .reduce((sum, folder) => sum + folder.unread, 0);
      const unreadBefore = inboxUnread();
      set({ syncing: true });
      try {
        const reports = await api.syncAll();
        const failed = reports.filter((report) => report.error);
        await get().reload();
        const fresh = Math.max(0, inboxUnread() - unreadBefore);
        if (failed.length > 0) {
          const accounts = get().accounts;
          const promptReport = failed.find(
            (report) =>
              needsPassword(report.error) &&
              accounts.find((account) => account.id === report.accountId)?.provider !== "gmail",
          );
          if (promptReport) {
            set({
              passwordPrompt: {
                accountId: promptReport.accountId,
                email: promptReport.email,
              },
            });
          } else {
            const missing = failed.filter((report) =>
              /No matching entry found in secure storage/i.test(report.error ?? ""),
            );
            if (missing.length > 1) {
              get().pushToast(
                `Нет пароля у ${missing.length} аккаунтов — задайте его в Настройках`,
              );
            } else if (missing.length === 1) {
              get().pushToast(`Нет пароля у ${missing[0].email} — задайте его в Настройках`);
            } else {
              get().pushToast(
                `Не синхронизировано ${failed[0].email}: ${syncErrorText(failed[0].error ?? "")}`,
              );
            }
          }
        } else {
          get().pushToast(
            fresh > 0 ? `Новых писем · ${fresh}` : "Синхронизация завершена",
          );
        }
      } catch (error) {
        get().pushToast(`Ошибка синхронизации: ${String(error)}`);
      } finally {
        set({ syncing: false });
      }
    },

    importDevSecrets: async () => {
      try {
        const added = await api.importDevSecrets();
        if (added > 0) {
          get().pushToast(`Перенесено паролей: ${added}`);
          await get().sync();
        } else {
          get().pushToast("Новых паролей в локальном файле нет");
        }
      } catch (error) {
        get().pushToast(`Не удалось перенести пароли: ${String(error)}`);
      }
    },

    setAddOpen: (open) => set({ addOpen: open }),

    openContextMenu: (x, y, items) => set({ contextMenu: { x, y, items } }),
    closeContextMenu: () => set({ contextMenu: null }),
    requestAccountDelete: (accountId) => set({ accountDelete: accountId }),
    cancelAccountDelete: () => set({ accountDelete: null }),

    trash: async (id) => {
      const threads = get().threads;
      const index = threads.findIndex((t) => t.id === id);
      const neighbour = threads[index + 1] ?? threads[index - 1] ?? null;
      const current = threads.find((t) => t.id === id);
      const flags = {
        [id]: { archived: current?.archived ?? false, trashed: current?.trashed ?? false },
      };
      await api.moveThread(id, "trash");
      set({ selection: [], selectionAnchor: null });
      await get().reload();
      if (get().openTabs.includes(id)) {
        await get().closeTab(id);
        if (!get().selectedId) await get().select(neighbour?.id ?? null);
      } else if (get().selectedId === id) {
        await get().select(neighbour?.id ?? null);
      }
      const undo = pushUndo("trash", [id], {}, flags);
      pushUndoToast("В корзине", undo);
    },

    syncAccount: async (id) => {
      try {
        const report = await api.syncAccount(id);
        await get().reload();
        if (report.error) {
          const account = get().accounts.find((item) => item.id === id);
          if (needsPassword(report.error) && account?.provider !== "gmail") {
            set({ passwordPrompt: { accountId: id, email: report.email } });
          } else {
            get().pushToast(`Не синхронизировано ${report.email}: ${syncErrorText(report.error)}`);
          }
        } else {
          get().pushToast("Аккаунт синхронизирован");
        }
      } catch (error) {
        get().pushToast(`Ошибка синхронизации: ${syncErrorText(String(error))}`);
      }
    },

    checkUpdate: async (silent = false) => {
      if (get().updateStatus === "checking" || get().updateStatus === "downloading" || get().updateStatus === "installing" || get().updateStatus === "ready") return;
      set({ updateStatus: "checking", updateError: null });
      try {
        const available = await checkForUpdate();
        if (available) {
          set({ updateVersion: available.version, updateStatus: "available" });
          if (!silent) get().pushToast(`Доступно обновление ${available.version}`);
        } else {
          set({ updateVersion: null, updateStatus: "idle" });
          if (!silent) get().pushToast("У вас последняя версия");
        }
      } catch (error) {
        set({ updateStatus: "error", updateError: String(error) });
        if (!silent) get().pushToast("Не удалось проверить обновления");
      }
    },

    downloadUpdate: async () => {
      if (get().updateStatus !== "available") return;
      set({ updateStatus: "downloading", updateProgress: null, updateError: null });
      try {
        await downloadUpdate((percent) => set({ updateProgress: percent }));
        set({ updateStatus: "ready", updateProgress: 100 });
        get().pushToast("Обновление скачано — нажмите на версию, чтобы установить");
      } catch (error) {
        set({ updateStatus: "error", updateError: String(error) });
        get().pushToast("Не удалось скачать обновление");
      }
    },

    installUpdate: async () => {
      if (get().updateStatus !== "ready") return;
      set({ updateStatus: "installing" });
      try {
        await installDownloaded();
      } catch (error) {
        set({ updateStatus: "error", updateError: String(error) });
        get().pushToast("Обновление не установилось");
      }
    },

    setNotifications: (enabled) => {
      set({ notificationsEnabled: enabled });
      try {
        localStorage.setItem("noct.notify", enabled ? "on" : "off");
      } catch {
        // ignore
      }
    },

    setSound: (enabled) => {
      set({ soundEnabled: enabled });
      try {
        localStorage.setItem("noct.sound", enabled ? "on" : "off");
      } catch {
        // ignore
      }
    },

    setBackground: (enabled) => {
      set({ backgroundEnabled: enabled });
      try {
        localStorage.setItem("noct.background", enabled ? "on" : "off");
      } catch {
        // ignore
      }
    },

    setAutoCopyCodes: (enabled) => {
      set({ autoCopyCodes: enabled });
      try {
        localStorage.setItem("noct.copyCodes", enabled ? "on" : "off");
      } catch {
        // ignore
      }
    },

    setSyncMinutes: (minutes) => {
      const value = Math.min(60, Math.max(0, Math.round(minutes)));
      set({ syncMinutes: value });
      try {
        localStorage.setItem("noct.syncMinutes", String(value));
      } catch {
        // ignore
      }
      void api.setSyncInterval(value * 60).catch(() => {});
    },

    setUndoSeconds: (seconds) => {
      const value = Math.min(60, Math.max(0, Math.round(seconds)));
      set({ undoSeconds: value });
      try {
        localStorage.setItem(UNDO_SECONDS_KEY, String(value));
      } catch {
        // private mode, ignore
      }
    },

    setRowActions: (enabled) => {
      set({ rowActions: enabled });
      try {
        localStorage.setItem(ROW_ACTIONS_KEY, enabled ? "on" : "off");
      } catch {
        // private mode, ignore
      }
    },

    setSwipeAction: (side, action) => {
      set(side === "left" ? { swipeLeft: action } : { swipeRight: action });
      try {
        localStorage.setItem(side === "left" ? SWIPE_LEFT_KEY : SWIPE_RIGHT_KEY, action);
      } catch {
        // private mode, ignore
      }
    },

    toggleSidebar: () => {
      const next = !get().sidebarCollapsed;
      set({ sidebarCollapsed: next });
      try {
        localStorage.setItem("noct.sidebar", next ? "collapsed" : "open");
      } catch {
        // private mode, ignore
      }
    },

    setSidebarCollapsed: (collapsed) => {
      set({ sidebarCollapsed: collapsed });
      try {
        localStorage.setItem("noct.sidebar", collapsed ? "collapsed" : "open");
      } catch {
        // private mode, ignore
      }
    },

    setWorkspaceTab: (tab) => {
      set({ workspaceTab: tab });
      // The contact list needs width; a collapsed strip cannot show it.
      if (tab === "contacts") {
        if (get().sidebarCollapsed) get().setSidebarCollapsed(false);
        // Refresh on every visit: new senders appear only after a sync.
        void get().loadContacts();
      }
    },

    loadContacts: async (query) => {
      const nextQuery = query ?? get().contactQuery;
      // Only the newest keystroke may update the list or the spinner.
      const seq = ++contactsSeq;
      set({ contactQuery: nextQuery, contactsLoading: true });
      try {
        const contacts = await api.suggestPeople(nextQuery, 400);
        if (seq !== contactsSeq) return;
        const selected = get().contactEmail;
        const keep = selected && contacts.some((person) => person.email === selected);
        set({
          contacts,
          contactsLoading: false,
          contactEmail: keep ? selected : (contacts[0]?.email ?? null),
        });
      } catch {
        if (seq !== contactsSeq) return;
        set({ contacts: [], contactsLoading: false, contactEmail: null });
      }
    },

    selectContact: (email) => set({ contactEmail: email }),

    closePasswordPrompt: () => set({ passwordPrompt: null }),

    trustSender: (email) => {
      const value = email.trim().toLowerCase();
      if (!value || get().trustedSenders.includes(value)) return;
      const next = [...get().trustedSenders, value];
      set({ trustedSenders: next });
      persistTrustedSenders(next);
    },

    untrustSender: (email) => {
      const value = email.trim().toLowerCase();
      const next = get().trustedSenders.filter((item) => item !== value);
      set({ trustedSenders: next });
      persistTrustedSenders(next);
    },

    openSettings: () => set({ settingsOpen: true }),
    closeSettings: () => set({ settingsOpen: false }),

    removeAccount: async (id) => {
      await api.removeAccount(id);
      await get().reload();
      const state = get();
      if (state.view !== "unified" && !state.threads.some((t) => t.id === state.selectedId)) {
        await state.select(state.threads[0]?.id ?? null);
      }
      get().pushToast("Аккаунт удалён");
    },

    setAccountPassword: async (id, password) => {
      try {
        await api.setAccountPassword(id, password);
        get().pushToast("Пароль сохранён");
        void get().syncAccount(id);
        return null;
      } catch (error) {
        return syncErrorText(String(error));
      }
    },

    reconnectGmail: async () => {
      try {
        const account = await api.gmailAuth();
        await get().reload();
        get().pushToast(`Gmail ${account.email} переподключён`);
        void get().syncAccount(account.id);
      } catch (error) {
        get().pushToast(`Не удалось переподключить Gmail: ${String(error)}`);
      }
    },

    updateAccount: async (id, input) => {
      try {
        await api.updateAccount(id, input);
        await get().reload();
        get().pushToast("Аккаунт обновлён");
        void get().syncAccount(id);
        return null;
      } catch (error) {
        return syncErrorText(String(error));
      }
    },

    openRules: async () => {
      set({ rulesOpen: true });
      await get().loadRules();
    },

    closeRules: () => set({ rulesOpen: false }),

    loadRules: async () => {
      const rules = await api.listRules();
      set({ rules });
    },

    addRule: async (input) => {
      await api.addRule(input);
      await get().loadRules();
      get().pushToast("Правило добавлено");
    },

    toggleRule: async (id, enabled) => {
      await api.setRuleEnabled(id, enabled);
      set((state) => ({
        rules: state.rules.map((rule) =>
          rule.id === id ? { ...rule, enabled } : rule,
        ),
      }));
    },

    removeRule: async (id) => {
      await api.deleteRule(id);
      await get().loadRules();
      get().pushToast("Правило удалено");
    },

    openComposer: async (mode, threadId, prefill) => {
      const seq = ++composeSeq;
      if (get().composerCloseConfirm) set({ composerCloseConfirm: false });
      // A minimized draft is still unsaved work. Expanding it is safer than
      // replacing it with a new compose window.
      const currentDraft = get().composer;
      if (currentDraft && !currentDraft.sending && get().composerMinimized) {
        set({ composerMinimized: false });
        get().pushToast("Сначала отправьте или закройте текущее письмо");
        return;
      }
      // A new draft always opens expanded, even if the previous one was
      // minimized into the corner card.
      if (get().composerMinimized) set({ composerMinimized: false });
      const state = get();

      // A draft left open when the app quit is restored on the next "new
      // message", not by popping a composer over the inbox on launch. Writing
      // to a known contact skips it, so old text can't leak to a new address.
      if (mode === "new" && !threadId && !prefill?.skipSavedDraft) {
        const saved = loadDraft();
        if (saved) {
          const restored = saved.draftId ? saved : { ...saved, draftId: newDraftId() };
          set({ composer: { ...restored, sending: false } });
          if (!saved.draftId) persistDraft(restored);
          scheduleServerDraft(restored);
          get().pushToast("Восстановлен черновик");
          return;
        }
      }

      // A reply from the list may point at a thread that is not open in the
      // reader yet; load it instead of opening an empty composer.
      let detail =
        state.detail && state.detail.thread.id === threadId ? state.detail : null;
      if (threadId && mode !== "new" && !detail) {
        try {
          detail = await api.getThread(threadId);
        } catch {
          detail = null;
        }
        // Another compose/close happened while the thread was loading.
        if (seq !== composeSeq) return;
        if (!detail) {
          get().pushToast("Не удалось загрузить письмо");
          return;
        }
      }

      const thread = threadId
        ? state.threads.find((t) => t.id === threadId) ?? detail?.thread
        : undefined;
      const accountId = thread?.accountId ?? state.accounts[0]?.id;
      if (!accountId) {
        state.pushToast("Сначала добавьте аккаунт");
        return;
      }
      const account = state.accounts.find((a) => a.id === accountId);
      if (!account) return;

      const last = detail?.messages[detail.messages.length - 1];
      const own = new Set(state.accounts.map((a) => a.email.toLowerCase()));
      const draft: ComposerDraft = {
        mode,
        accountId,
        to: prefill?.to ?? "",
        cc: "",
        bcc: "",
        subject: "",
        body: "",
        sending: false,
        attachments: [],
      };

      if (mode !== "new" && thread && last) {
        draft.threadId = thread.id;
        draft.subject = withPrefix(
          thread.subject,
          mode === "forward" ? "Fwd: " : "Re: ",
        );
        draft.body =
          mode === "forward"
            ? forwardBlock(last)
            : quoteBody(last);

        if (mode === "reply" || mode === "replyAll") {
          draft.to = last.from.email;
        }
        if (mode === "replyAll") {
          const copies = [...last.to, ...last.cc]
            .map((person) => person.email)
            .filter(
              (mail) =>
                !own.has(mail.toLowerCase()) &&
                mail.toLowerCase() !== last.from.email.toLowerCase(),
            );
          draft.cc = Array.from(new Set(copies)).join(", ");
        }
      }

      const signature = loadSignature(accountId).trim();
      if (signature) {
        draft.body = draft.body
          ? `-- \n${signature}\n\n${draft.body}`
          : `\n\n-- \n${signature}`;
      }

      draft.draftId = newDraftId();
      persistDraft(draft);
      set({ composer: draft });
      scheduleServerDraft(draft);
    },

    updateComposer: (patch) =>
      set((state) => {
        const previous = state.composer;
        const composer = state.composer
          ? {
              ...state.composer,
              ...patch,
              ...("body" in patch || "subject" in patch || "attachments" in patch
                ? { attachmentWarned: false }
                : {}),
            }
          : state.composer;
        if (previous && composer && previous.accountId !== composer.accountId) {
          deleteServerDraft(previous.accountId, previous.draftId);
        }
        schedulePersistDraft(composer);
        scheduleServerDraft(composer);
        return { composer };
      }),

    closeComposer: () => {
      const draft = get().composer;
      if (!draft || draft.sending) return;
      // Cancel a reply whose thread is still loading.
      composeSeq += 1;
      persistDraft(null);
      if (draft.draftId && draftHasContent(draft)) {
        deleteServerDraft(draft.accountId, draft.draftId);
      }
      set({ composer: null, composerMinimized: false, composerCloseConfirm: false });
    },

    requestCloseComposer: () => {
      const draft = get().composer;
      if (!draft || draft.sending) return;
      const dirty =
        [draft.to, draft.cc, draft.bcc, draft.subject, draft.body].some(
          (value) => value.trim().length > 0,
        ) || draft.attachments.length > 0;
      if (!dirty) {
        get().closeComposer();
        return;
      }
      set({ composerCloseConfirm: true });
    },

    cancelCloseComposer: () => set({ composerCloseConfirm: false }),

    confirmCloseComposer: () => {
      set({ composerCloseConfirm: false });
      get().closeComposer();
    },

    saveAndCloseComposer: () => {
      const draft = get().composer;
      if (!draft || draft.sending) return;
      composeSeq += 1;
      persistDraft({ ...draft, sending: false });
      flushServerDraftNow(draft);
      set({ composer: null, composerMinimized: false, composerCloseConfirm: false });
      get().pushToast("Черновик сохранён");
      if (get().view === "drafts") void get().reload();
    },

    setComposerMinimized: (minimized) => {
      set({ composerMinimized: minimized });
      if (minimized) flushServerDraftNow(get().composer);
    },

    sendComposer: async () => {
      const draft = get().composer;
      if (!draft || draft.sending) return;

      const to = splitAddresses(draft.to);
      if (to.length === 0) {
        set({ composer: { ...draft, error: "Укажите получателя" }, composerMinimized: false });
        return;
      }

      if (draft.attachments.length === 0 && !draft.attachmentWarned) {
        // Only look at the author's own text, not a quoted previous letter.
        const ownText = draft.body.split(/\n(?:--\s|>)/)[0] ?? draft.body;
        const mentionsAttachment =
          /(?:во\s+вложени[ия]|в\s+приложени[ия]|прикреп(?:ил|ила|ляю|лено|лён)|вложил[аи]?\b)/i.test(
            ownText,
          ) ||
          /(?:во\s+вложени[ия]|с\s+вложением)/i.test(draft.subject);
        if (mentionsAttachment) {
          set({
            composer: {
              ...draft,
              attachmentWarned: true,
              error:
                "Похоже, вы упомянули вложение, но файл не прикреплён. Нажмите «Отправить» ещё раз, чтобы отправить без вложения.",
            },
            composerMinimized: false,
          });
          return;
        }
      }

      const snapshot: ComposerDraft = { ...draft, sending: false };
      persistDraft(null);
      set({ composer: null, composerMinimized: false, composerCloseConfirm: false });

      const deliver = async () => {
        try {
          const threadId = await api.sendMessage({
            accountId: snapshot.accountId,
            to,
            cc: splitAddresses(snapshot.cc),
            bcc: splitAddresses(snapshot.bcc),
            subject: snapshot.subject,
            body: snapshot.body,
            threadId: snapshot.threadId,
            attachments: snapshot.attachments.map((file) => file.path),
          });
          await get().reload();
          if (threadId && get().threads.some((thread) => thread.id === threadId)) {
            await get().select(threadId);
          }
          deleteServerDraft(snapshot.accountId, snapshot.draftId);
          get().pushToast("Письмо отправлено");
        } catch (error) {
          const restored = { ...snapshot, sending: false, error: String(error) };
          persistDraft(restored);
          set({ composer: restored, composerMinimized: false });
          get().pushToast("Не отправлено: проверьте ошибку в письме");
        }
      };

      const delay = Math.max(0, get().undoSeconds) * 1000;
      if (delay === 0) {
        void deliver();
        return;
      }
      const timer = window.setTimeout(() => void deliver(), delay);
      get().pushToastAction(
        `Отправка через ${Math.round(delay / 1000)} с`,
        "Отменить",
        () => {
          window.clearTimeout(timer);
          persistDraft(snapshot);
          set({ composer: snapshot });
        },
        delay,
      );
    },

    openSnooze: (ids) => {
      const state = get();
      const explicit = (ids ?? []).filter(Boolean);
      const targets = explicit.length
        ? explicit
        : state.selection.length > 1
          ? state.selection
          : state.selectedId
            ? [state.selectedId]
            : [];
      if (targets.length === 0) return;
      set({ snoozeOpen: true, snoozeTargets: targets });
    },

    closeSnooze: () => set({ snoozeOpen: false, snoozeTargets: [] }),

    applySnooze: async (until) => {
      const ids = get().snoozeTargets;
      if (ids.length === 0) return;
      await api.snoozeThreads(ids, until);
      set({
        snoozeOpen: false,
        snoozeTargets: [],
        selection: [],
        selectionAnchor: null,
        selectedId: null,
        detail: null,
      });
      await get().reload();
      get().pushToast(`Отложено до ${formatSnooze(until)}`);
    },

    unsnoozeNow: async (ids) => {
      const state = get();
      const targets = ids?.length
        ? ids
        : state.snoozeTargets.length > 0
          ? state.snoozeTargets
          : state.selection.length > 0
            ? state.selection
            : state.selectedId
              ? [state.selectedId]
              : [];
      if (targets.length === 0) return;
      await api.unsnoozeThreads(targets);
      set({
        snoozeOpen: false,
        snoozeTargets: [],
        selection: [],
        selectionAnchor: null,
        selectedId: null,
        detail: null,
      });
      await get().reload();
      get().pushToast("Возвращено в инбокс");
    },

    setView: async (view, accountId = null) => {
      set({
        workspaceTab: "mail",
        view,
        accountId,
        selection: [],
        selectionAnchor: null,
      });
      await loadThreads();
      set({ selectedId: null, detail: null });
    },

    setFilters: async (patch) => {
      set({ ...patch, workspaceTab: "mail" });
      const threads = await loadThreads();
      if (get().selectedId && !threads.some((t) => t.id === get().selectedId)) {
        set({ selectedId: null, detail: null });
      }
    },

    setHideArchived: async (hide) => {
      set({ hideArchived: hide, workspaceTab: "mail" });
      const threads = await loadThreads();
      if (get().selectedId && !threads.some((t) => t.id === get().selectedId)) {
        set({ selectedId: null, detail: null });
      }
    },

    select: async (id) => {
      if (!id) {
        set({ selectedId: null, detail: null });
        return;
      }
      const state = get();
      let tabs = state.openTabs;
      if (!tabs.includes(id)) {
        // Clicking a thread either fills the active tab or, with no active
        // tab, reuses the first one. ⌘T is the explicit "new tab" path.
        if (state.selectedId && tabs.includes(state.selectedId)) {
          tabs = tabs.map((tab) => (tab === state.selectedId ? id : tab));
        } else if (tabs.length > 0) {
          tabs = [id, ...tabs.slice(1)];
        } else {
          tabs = [id];
        }
      }
      const title =
        state.threads.find((thread) => thread.id === id)?.subject ??
        (state.detail?.thread.id === id ? state.detail.thread.subject : undefined) ??
        state.tabTitles[id] ??
        "Письмо";
      const titles: Record<string, string> = {};
      for (const tab of tabs) {
        titles[tab] = tab === id ? title : (state.tabTitles[tab] ?? "Письмо");
      }
      const cached = detailCache.get(id);
      set({
        openTabs: tabs,
        tabTitles: titles,
        selectedId: id,
        detailLoading: !cached,
        ...(cached ? { detail: cached } : {}),
      });
      const detail = cached ?? (await fetchThreadDetail(id, true));
      if (get().selectedId !== id) return;
      if (!cached) {
        set({
          detail,
          detailLoading: false,
          tabTitles: detail
            ? { ...get().tabTitles, [id]: detail.thread.subject || "Письмо" }
            : get().tabTitles,
        });
      }

      if (detail?.thread.unread) {
        // Optimistic: show the thread as read immediately, mirror the flag to
        // the server in the background so switching stays instant.
        set((s) => ({
          threads: s.threads.map((t) => (t.id === id ? { ...t, unread: false } : t)),
          detail:
            s.detail && s.detail.thread.id === id
              ? {
                  thread: { ...s.detail.thread, unread: false },
                  messages: s.detail.messages.map((m) => ({ ...m, unread: false })),
                }
              : s.detail,
        }));
        const updated = get().detail;
        if (updated?.thread.id === id) rememberDetail(updated);
        void api.setThreadRead(id, true).catch(() => undefined);
        // Rapidly opening unread messages should not run the full counter
        // aggregation for each one; one refresh half a second later is enough.
        if (readRefreshTimer === undefined) {
          readRefreshTimer = window.setTimeout(() => {
            readRefreshTimer = undefined;
            void (async () => {
              const boot = await api.bootstrap();
              set({
                accounts: boot.accounts,
                folders: boot.folders,
                snoozedCount: boot.snoozed,
                accountViews: boot.accountViews,
              });
            })();
          }, 700);
        }
      }
      prefetchNeighbours(id);
    },

    openTab: async (id) => {
      const state = get();
      let target = id ?? state.selectedId ?? state.threads[0]?.id;
      // Pressing ⌘T while the current mail is already open should still give
      // a new tab: take the next thread that isn't in the strip yet.
      if (!id && target && state.openTabs.includes(target)) {
        target = state.threads.find((thread) => !state.openTabs.includes(thread.id))?.id ?? target;
      }
      if (!target) return;
      if (state.openTabs.includes(target)) {
        await state.select(target);
        return;
      }
      const title =
        state.threads.find((thread) => thread.id === target)?.subject ??
        state.tabTitles[target] ??
        "Письмо";
      set({
        workspaceTab: "mail",
        openTabs: [...state.openTabs, target],
        tabTitles: { ...state.tabTitles, [target]: title },
      });
      await get().select(target);
    },

    closeTab: async (id) => {
      const state = get();
      const target = id ?? state.selectedId;
      if (!target) return;
      const index = state.openTabs.indexOf(target);
      if (index < 0) return;

      const titles = { ...state.tabTitles };
      delete titles[target];
      const tabs = state.openTabs.filter((tab) => tab !== target);

      if (state.selectedId !== target) {
        set({ openTabs: tabs, tabTitles: titles });
        return;
      }

      const neighbour = state.openTabs[index + 1] ?? state.openTabs[index - 1] ?? null;
      set({
        openTabs: tabs,
        tabTitles: titles,
        selectedId: null,
        detail: null,
      });
      if (neighbour) await get().select(neighbour);
    },

    clickThread: async (id, mode) => {
      const { threads, selection, selectionAnchor } = get();

      if (mode === "toggle") {
        const has = selection.includes(id);
        set({
          selection: has ? selection.filter((x) => x !== id) : [...selection, id],
          selectionAnchor: id,
        });
        if (!has) await get().select(id);
        return;
      }

      if (mode === "range") {
        const anchorId = selectionAnchor ?? id;
        const from = threads.findIndex((t) => t.id === anchorId);
        const to = threads.findIndex((t) => t.id === id);
        if (from < 0 || to < 0) {
          await selectSingle(id);
          return;
        }
        const [lo, hi] = from <= to ? [from, to] : [to, from];
        set({
          selection: threads.slice(lo, hi + 1).map((t) => t.id),
          selectionAnchor: anchorId,
        });
        await get().select(id);
        return;
      }

      await selectSingle(id);
    },

    selectAll: () => {
      const { threads } = get();
      if (threads.length === 0) return;
      set({
        selection: threads.map((t) => t.id),
        selectionAnchor: threads[0].id,
      });
    },

    clearSelection: () => {
      const { selection, selectionAnchor, selectedId } = get();
      if (selection.length === 0) {
        set({ selection: [], selectionAnchor: null });
        return;
      }
      pushUndo("selection", selection, {}, {}, {
        ids: selection,
        anchor: selectionAnchor,
        selectedId,
      });
      set({ selection: [], selectionAnchor: null });
    },

    extendSelection: async (delta) => {
      const { threads, selectedId, selectionAnchor } = get();
      if (threads.length === 0) return;
      const currentIndex = Math.max(
        0,
        threads.findIndex((t) => t.id === selectedId),
      );
      const nextIndex = Math.min(threads.length - 1, Math.max(0, currentIndex + delta));
      const anchorId = selectionAnchor ?? threads[currentIndex].id;
      const anchorIndex = threads.findIndex((t) => t.id === anchorId);
      const [lo, hi] =
        anchorIndex <= nextIndex ? [anchorIndex, nextIndex] : [nextIndex, anchorIndex];
      set({
        selection: threads.slice(Math.max(0, lo), hi + 1).map((t) => t.id),
        selectionAnchor: anchorId,
      });
      await get().select(threads[nextIndex].id);
    },

    bulk: async (action) => {
      const ids = get().selection;
      if (ids.length === 0) return;

      const count = ids.length;
      const threads = get().threads;
      const flagSnapshot: Record<string, { archived: boolean; trashed: boolean }> = {};
      if (action === "archive" || action === "inbox" || action === "trash") {
        for (const id of ids) {
          const thread = threads.find((item) => item.id === id);
          flagSnapshot[id] = {
            archived: threadArchived(thread),
            trashed: thread?.trashed ?? false,
          };
        }
      }
      let undo: UndoEntry | null = null;

      if (action === "read" || action === "unread") {
        const previous: Record<string, boolean> = {};
        for (const id of ids) {
          previous[id] = threads.find((t) => t.id === id)?.unread ?? false;
        }
        await api.setThreadsRead(ids, action === "read");
        undo = pushUndo("read", ids, previous);
      } else if (action === "star") {
        const previous: Record<string, boolean> = {};
        for (const id of ids) {
          previous[id] = threads.find((t) => t.id === id)?.starred ?? false;
        }
        await api.starThreads(ids, true);
        undo = pushUndo("star", ids, previous);
      } else if (action === "archive") {
        set({ archivingIds: ids });
        await new Promise((resolve) => window.setTimeout(resolve, archiveDelay()));
        try {
          await api.moveThreads(ids, "archive");
        } catch (error) {
          set({ archivingIds: [] });
          throw error;
        }
        undo = pushUndo("archive", ids, {}, flagSnapshot);
      } else if (action === "inbox") {
        await api.moveThreads(ids, "inbox");
        undo = pushUndo("archive", ids, {}, flagSnapshot);
      } else if (action === "trash") {
        await api.moveThreads(ids, "trash");
        undo = pushUndo("trash", ids, {}, flagSnapshot);
      }

      const active = get().selectedId;
      const removesTabs = action === "archive" || action === "inbox" || action === "trash";
      let remainingTabs = get().openTabs;
      let titles = get().tabTitles;
      if (removesTabs) {
        remainingTabs = get().openTabs.filter((id) => !ids.includes(id));
        titles = { ...get().tabTitles };
        for (const id of ids) delete titles[id];
      }
      const activeRemoved = Boolean(active && removesTabs && ids.includes(active));

      set({
        selection: [],
        selectionAnchor: null,
        ...(removesTabs ? { openTabs: remainingTabs, tabTitles: titles } : {}),
        ...(activeRemoved ? { selectedId: null, detail: null } : {}),
      });
      await get().reload();
      set({ archivingIds: [] });

      if (activeRemoved) {
        const next =
          remainingTabs[0] ??
          get()
            .threads.find((thread) => !ids.includes(thread.id))?.id ??
          null;
        await get().select(next);
      }

      const labels: Record<BulkAction, string> = {
        read: "прочитано",
        unread: "непрочитано",
        star: "в избранном",
        archive: "в архиве",
        inbox: "возвращено в инбокс",
        trash: "в корзине",
      };
      pushUndoToast(`${count} ${lettersWord(count)} ${labels[action]}`, undo);
    },

    undoLast: async () => {
      const now = Date.now();
      undoStack = undoStack.filter((entry) => entry.expiresAt > now);
      const entry = undoStack[undoStack.length - 1];
      if (!entry) {
        get().pushToast("Нечего отменять");
        return;
      }
      await undoEntry(entry);
    },

    openThread: async (id) => {
      set({ workspaceTab: "mail" });
      if (!get().threads.some((t) => t.id === id)) {
        set({ view: "all", accountId: null });
        await loadThreads();
      }
      await selectSingle(id);
    },

    toggleRead: async (id) => {
      const thread = get().threads.find((t) => t.id === id);
      if (!thread) return;
      const read = thread.unread;
      await api.setThreadRead(id, read);
      set((s) => ({
        threads: s.threads.map((t) => (t.id === id ? { ...t, unread: !read } : t)),
        detail:
          s.detail && s.detail.thread.id === id
            ? {
                thread: { ...s.detail.thread, unread: !read },
                messages: s.detail.messages.map((m) => ({ ...m, unread: !read })),
              }
            : s.detail,
      }));
      const updatedDetail = get().detail;
      if (updatedDetail?.thread.id === id) rememberDetail(updatedDetail);
      const boot = await api.bootstrap();
      set({ folders: boot.folders, accounts: boot.accounts });
      const undo = pushUndo("read", [id], { [id]: thread.unread });
      pushUndoToast(read ? "Помечено прочитанным" : "Помечено непрочитанным", undo);
    },

    toggleStar: async (id) => {
      const thread = get().threads.find((t) => t.id === id);
      const previousStarred = thread?.starred ?? false;
      const starred = await api.toggleStar(id);
      set((s) => ({
        threads: s.threads.map((t) => (t.id === id ? { ...t, starred } : t)),
        detail:
          s.detail && s.detail.thread.id === id
            ? { ...s.detail, thread: { ...s.detail.thread, starred } }
            : s.detail,
      }));
      const undo = pushUndo("star", [id], { [id]: previousStarred });
      pushUndoToast(starred ? "В избранном" : "Убрано из избранного", undo);
      const boot = await api.bootstrap();
      set({
        accounts: boot.accounts,
        folders: boot.folders,
        snoozedCount: boot.snoozed,
        accountViews: boot.accountViews,
      });
      if (get().view === "starred") await loadThreads();
    },

    archive: async (id) => {
      const threads = get().threads;
      const index = threads.findIndex((t) => t.id === id);
      const neighbour = threads[index + 1] ?? threads[index - 1] ?? null;
      const current = threads.find((t) => t.id === id);
      const flags = {
        [id]: { archived: threadArchived(current), trashed: current?.trashed ?? false },
      };
      set({ archivingIds: [id] });
      const animation = new Promise<void>((resolve) =>
        window.setTimeout(resolve, archiveDelay()),
      );
      try {
        await Promise.all([animation, api.moveThread(id, "archive")]);
      } catch (error) {
        set({ archivingIds: [] });
        throw error;
      }
      detailCache.delete(id);
      set({ selection: [], selectionAnchor: null });
      await get().reload();
      set({ archivingIds: [] });
      if (get().openTabs.includes(id)) {
        await get().closeTab(id);
        if (!get().selectedId) await get().select(neighbour?.id ?? null);
      } else if (get().selectedId === id) {
        await get().select(neighbour?.id ?? null);
      }
      const undo = pushUndo("archive", [id], {}, flags);
      pushUndoToast("В архиве", undo);
    },

    unarchive: async (id) => {
      const threads = get().threads;
      const index = threads.findIndex((t) => t.id === id);
      const neighbour = threads[index + 1] ?? threads[index - 1] ?? null;
      const current = threads.find((t) => t.id === id);
      const flags = {
        [id]: { archived: threadArchived(current), trashed: current?.trashed ?? false },
      };
      await api.moveThread(id, "inbox");
      detailCache.delete(id);
      set({ selection: [], selectionAnchor: null });
      await get().reload();
      if (get().openTabs.includes(id)) {
        await get().closeTab(id);
        if (!get().selectedId) await get().select(neighbour?.id ?? null);
      } else if (get().selectedId === id) {
        await get().select(neighbour?.id ?? null);
      }
      const undo = pushUndo("archive", [id], {}, flags);
      pushUndoToast("Возвращено в инбокс", undo);
    },

    loadMessageBodies: (ids) => {
      if (ids.length > 0) enqueueMessageBodies(ids);
    },

    unsubscribeFrom: async (message) => {
      const info = parseUnsubscribe(message.listUnsubscribe, message.listUnsubscribePost);
      if (!info) return;
      if (info.oneClick) {
        try {
          await api.unsubscribeOneClick(info.oneClick);
          const next = Array.from(new Set([...get().unsubscribedIds, message.id])).slice(-500);
          set({ unsubscribedIds: next });
          persistUnsubscribedIds(next);
          get().pushToast("Вы отписались от рассылки");
        } catch (error) {
          get().pushToast(`Не удалось отписаться: ${String(error)}`);
        }
        return;
      }
      if (info.mailto) {
        await get().openComposer("new", undefined, {
          to: info.mailto,
          skipSavedDraft: true,
        });
        get().updateComposer({ subject: info.mailtoSubject || "unsubscribe" });
        get().pushToast("Письмо для отписки готово — отправьте его");
        return;
      }
      if (info.httpUrl) {
        await openExternal(info.httpUrl);
        get().pushToast("Открыли страницу отписки в браузере");
      }
    },

    step: (delta) => {
      const { threads, selectedId } = get();
      if (threads.length === 0) return;
      const index = threads.findIndex((t) => t.id === selectedId);
      const next = Math.min(threads.length - 1, Math.max(0, index + delta));
      const target = threads[next];
      if (target && target.id !== selectedId) {
        set({ selection: [], selectionAnchor: target.id });
        void get().select(target.id);
      }
    },

    setPaletteOpen: (open) => set({ paletteOpen: open }),

    pushToast: (text) => {
      const id = ++toastSeq;
      set((s) => ({ toasts: [...s.toasts, { id, text, duration: 2600 }] }));
      window.setTimeout(() => {
        set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
      }, 2600);
    },

    pushToastAction: (text, label, run, duration = 5200) => {
      const id = ++toastSeq;
      set((s) => ({
        toasts: [...s.toasts, { id, text, actionLabel: label, action: run, duration }],
      }));
      window.setTimeout(() => {
        set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
      }, duration);
    },

    dismissToast: (id) => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    },
  };
});

// The open tab strip is small enough to keep in localStorage; it is restored
// during `init` once the thread list is known. Compare the state slices by
// reference first: typing in the composer or moving the cursor must not
// serialize three objects on every keystroke.
let lastTabsSnapshot = "";
let prevTabs: string[] | null = null;
let prevTabTitles: Record<string, string> | null = null;
let prevActive: string | null = null;
useMail.subscribe((state) => {
  if (
    state.openTabs === prevTabs &&
    state.tabTitles === prevTabTitles &&
    state.selectedId === prevActive
  ) {
    return;
  }
  prevTabs = state.openTabs;
  prevTabTitles = state.tabTitles;
  prevActive = state.selectedId;
  const payload = JSON.stringify({
    tabs: state.openTabs,
    active: state.selectedId,
    titles: state.tabTitles,
  });
  if (payload === lastTabsSnapshot) return;
  lastTabsSnapshot = payload;
  try {
    localStorage.setItem(TABS_KEY, payload);
  } catch {
    // private mode, ignore
  }
});
