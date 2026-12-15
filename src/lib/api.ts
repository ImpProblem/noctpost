import { invoke } from "@tauri-apps/api/core";
import { mockInvoke } from "./mock";
import type {
  Account,
  MessageBody,
  Bootstrap,
  ContactMessage,
  NewAccountInput,
  NewRule,
  Rule,
  OutgoingMessage,
  PersonSuggestion,
  SearchHit,
  SyncReport,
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
  getThreadHeaders: (threadId: string) =>
    call<ThreadDetail | null>("get_thread_headers", { threadId }),
  getMessageBodies: (ids: string[]) =>
    call<MessageBody[]>("get_message_bodies", { ids }),
  search: (query: string, limit = 60) => call<SearchHit[]>("search_mail", { query, limit }),
  setThreadRead: (threadId: string, read: boolean) =>
    call<null>("set_thread_read", { threadId, read }),
  setThreadsRead: (threadIds: string[], read: boolean) =>
    call<null>("set_threads_read", { threadIds, read }),
  toggleStar: (threadId: string) => call<boolean>("toggle_star", { threadId }),
  starThreads: (threadIds: string[], starred: boolean) =>
    call<null>("star_threads", { threadIds, starred }),
  moveThread: (threadId: string, targetKind: string) =>
    call<null>("move_thread", { threadId, targetKind }),
  moveThreads: (threadIds: string[], targetKind: string) =>
    call<null>("move_threads", { threadIds, targetKind }),
  restoreThreads: (threadIds: string[]) => call<null>("restore_threads", { threadIds }),
  restoreThreadsExact: (
    states: Array<{ threadId: string; archived: boolean; trashed: boolean }>,
  ) => call<null>("restore_threads_exact", { states }),
  snoozeThreads: (threadIds: string[], until: number) =>
    call<null>("snooze_threads", { threadIds, until }),
  unsnoozeThreads: (threadIds: string[]) => call<null>("unsnooze_threads", { threadIds }),
  sendMessage: (input: OutgoingMessage) => call<string>("send_message", { input }),
  suggestPeople: (query: string, limit = 100) =>
    call<PersonSuggestion[]>("suggest_people", { query, limit }),
  listContactMessages: (email: string, direction: "sent" | "received", limit = 200) =>
    call<ContactMessage[]>("list_contact_messages", { email, direction, limit }),
  saveAttachment: (attachmentId: string, path: string) =>
    call<null>("save_attachment", { attachmentId, path }),
  listRules: () => call<Rule[]>("list_rules"),
  addRule: (input: NewRule) => call<Rule>("add_rule", { input }),
  setRuleEnabled: (ruleId: string, enabled: boolean) =>
    call<null>("set_rule_enabled", { ruleId, enabled }),
  deleteRule: (ruleId: string) => call<null>("delete_rule", { ruleId }),
  unreadTotal: () => call<number>("unread_total"),
  addAccount: (input: NewAccountInput) => call<Account>("add_account", { input }),
  setAccountPassword: (accountId: string, password: string) =>
    call<null>("set_account_password", { accountId, password }),
  updateAccount: (
    accountId: string,
    input: {
      name: string;
      username?: string;
      imapHost: string;
      imapPort: number;
      smtpHost: string;
      smtpPort: number;
      password?: string;
    },
  ) => call<Account>("update_account", { accountId, input }),
  gmailAuth: () => call<Account>("gmail_auth"),
  removeAccount: (accountId: string) => call<null>("remove_account", { accountId }),
  syncAll: () => call<SyncReport[]>("sync_all"),
  syncAccount: (accountId: string) => call<SyncReport>("sync_account", { accountId }),
  importDevSecrets: () => call<number>("import_dev_secrets"),
  restartApp: () => call<null>("restart_app"),
  installUpdateNow: () => call<null>("install_update_now"),
  openExternal: (url: string) => call<null>("open_external", { url }),
  setSyncInterval: (seconds: number) => call<null>("set_sync_interval", { seconds }),
  saveDraft: (
    accountId: string,
    draftId: string,
    input: {
      accountId: string;
      to: string[];
      cc: string[];
      bcc: string[];
      subject: string;
      body: string;
      threadId?: string;
      attachments: string[];
    },
  ) => call<null>("save_draft", { accountId, draftId, input }),
  deleteDraft: (accountId: string, draftId: string) =>
    call<null>("delete_draft", { accountId, draftId }),
  unsubscribeOneClick: (url: string) =>
    call<null>("unsubscribe_one_click", { url }),
  copyToClipboard: (text: string) => call<null>("copy_to_clipboard", { text }),
};
