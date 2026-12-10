import { invoke } from "@tauri-apps/api/core";
import { mockInvoke } from "./mock";
import type {
  Bootstrap,
  SearchHit,
  ThreadDetail,
  ThreadFilter,
  ThreadSummary,
} from "../types";

/** True when running inside the Tauri shell, false in a plain browser. */
export const isTauri =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in (window as object);

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (isTauri) return invoke<T>(cmd, args);
  return mockInvoke<T>(cmd, args);
}

export const api = {
  bootstrap: () => call<Bootstrap>("bootstrap"),
  listThreads: (filter: ThreadFilter) => call<ThreadSummary[]>("list_threads", { filter }),
  getThread: (threadId: string) => call<ThreadDetail | null>("get_thread", { threadId }),
  search: (query: string, limit = 60) => call<SearchHit[]>("search_mail", { query, limit }),
  setThreadRead: (threadId: string, read: boolean) =>
    call<null>("set_thread_read", { threadId, read }),
  toggleStar: (threadId: string) => call<boolean>("toggle_star", { threadId }),
  moveThread: (threadId: string, targetKind: string) =>
    call<null>("move_thread", { threadId, targetKind }),
  unreadTotal: () => call<number>("unread_total"),
};
