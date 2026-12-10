import { create } from "zustand";
import { api } from "../lib/api";
import type { Account, Folder, ThreadDetail, ThreadSummary } from "../types";

export interface Toast {
  id: number;
  text: string;
}

interface MailState {
  ready: boolean;
  accounts: Account[];
  folders: Folder[];
  view: string;
  accountId: string | null;
  unreadOnly: boolean;
  starredOnly: boolean;
  threads: ThreadSummary[];
  selectedId: string | null;
  detail: ThreadDetail | null;
  detailLoading: boolean;
  paletteOpen: boolean;
  toasts: Toast[];
  init: () => Promise<void>;
  reload: () => Promise<void>;
  setView: (view: string, accountId?: string | null) => Promise<void>;
  setFilters: (patch: Partial<Pick<MailState, "unreadOnly" | "starredOnly">>) => Promise<void>;
  select: (id: string | null) => Promise<void>;
  openThread: (id: string) => Promise<void>;
  toggleRead: (id: string) => Promise<void>;
  toggleStar: (id: string) => Promise<void>;
  archive: (id: string) => Promise<void>;
  step: (delta: number) => void;
  setPaletteOpen: (open: boolean) => void;
  pushToast: (text: string) => void;
}

let toastSeq = 0;

export const useMail = create<MailState>((set, get) => {
  const currentFilter = () => {
    const s = get();
    return {
      accountId: s.accountId,
      view: s.view,
      unreadOnly: s.unreadOnly,
      starredOnly: s.starredOnly,
      limit: 300,
      offset: 0,
    };
  };

  const loadThreads = async () => {
    const threads = await api.listThreads(currentFilter());
    set({ threads });
    return threads;
  };

  return {
    ready: false,
    accounts: [],
    folders: [],
    view: "unified",
    accountId: null,
    unreadOnly: false,
    starredOnly: false,
    threads: [],
    selectedId: null,
    detail: null,
    detailLoading: false,
    paletteOpen: false,
    toasts: [],

    init: async () => {
      const boot = await api.bootstrap();
      set({ accounts: boot.accounts, folders: boot.folders });
      const threads = await loadThreads();
      set({ ready: true });
      if (threads[0]) await get().select(threads[0].id);
    },

    reload: async () => {
      const boot = await api.bootstrap();
      set({ accounts: boot.accounts, folders: boot.folders });
      await loadThreads();
    },

    setView: async (view, accountId = null) => {
      set({ view, accountId, detail: null, selectedId: null });
      const threads = await loadThreads();
      if (threads[0]) await get().select(threads[0].id);
    },

    setFilters: async (patch) => {
      set(patch);
      const threads = await loadThreads();
      if (get().selectedId && !threads.some((t) => t.id === get().selectedId)) {
        await get().select(threads[0]?.id ?? null);
      }
    },

    select: async (id) => {
      if (!id) {
        set({ selectedId: null, detail: null });
        return;
      }
      set({ selectedId: id, detailLoading: true });
      const detail = await api.getThread(id);
      if (get().selectedId !== id) return;
      set({ detail, detailLoading: false });

      if (detail?.thread.unread) {
        await api.setThreadRead(id, true);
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
        const boot = await api.bootstrap();
        set({ accounts: boot.accounts, folders: boot.folders });
      }
    },

    openThread: async (id) => {
      if (!get().threads.some((t) => t.id === id)) {
        set({ view: "all", accountId: null });
        await loadThreads();
      }
      await get().select(id);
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
      const boot = await api.bootstrap();
      set({ folders: boot.folders, accounts: boot.accounts });
      get().pushToast(read ? "Помечено прочитанным" : "Помечено непрочитанным");
    },

    toggleStar: async (id) => {
      const starred = await api.toggleStar(id);
      set((s) => ({
        threads: s.threads.map((t) => (t.id === id ? { ...t, starred } : t)),
        detail:
          s.detail && s.detail.thread.id === id
            ? { ...s.detail, thread: { ...s.detail.thread, starred } }
            : s.detail,
      }));
      get().pushToast(starred ? "В избранном" : "Убрано из избранного");
      if (get().view === "starred") await loadThreads();
    },

    archive: async (id) => {
      const threads = get().threads;
      const index = threads.findIndex((t) => t.id === id);
      const neighbour = threads[index + 1] ?? threads[index - 1] ?? null;
      await api.moveThread(id, "archive");
      await get().reload();
      if (get().selectedId === id) await get().select(neighbour?.id ?? null);
      get().pushToast("В архиве");
    },

    step: (delta) => {
      const { threads, selectedId } = get();
      if (threads.length === 0) return;
      const index = threads.findIndex((t) => t.id === selectedId);
      const next = Math.min(threads.length - 1, Math.max(0, index + delta));
      const target = threads[next];
      if (target && target.id !== selectedId) void get().select(target.id);
    },

    setPaletteOpen: (open) => set({ paletteOpen: open }),

    pushToast: (text) => {
      const id = ++toastSeq;
      set((s) => ({ toasts: [...s.toasts, { id, text }] }));
      window.setTimeout(() => {
        set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
      }, 2600);
    },
  };
});
