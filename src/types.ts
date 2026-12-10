export type FolderKind =
  | "inbox"
  | "sent"
  | "drafts"
  | "archive"
  | "trash"
  | "spam"
  | "custom";

export interface Person {
  name: string;
  email: string;
}

export interface Account {
  id: string;
  name: string;
  provider: string;
  email: string;
  color: string;
}

export interface Folder {
  id: string;
  accountId: string;
  name: string;
  kind: FolderKind;
  position: number;
  unread: number;
  total: number;
}

export interface ThreadSummary {
  id: string;
  accountId: string;
  accountColor: string;
  folderId: string;
  folderKind: FolderKind;
  subject: string;
  snippet: string;
  participants: Person[];
  labels: string[];
  lastMessageAt: number;
  unread: boolean;
  starred: boolean;
  hasAttachments: boolean;
  messageCount: number;
}

export interface Message {
  id: string;
  threadId: string;
  accountId: string;
  from: Person;
  to: Person[];
  cc: Person[];
  subject: string;
  bodyText: string;
  bodyHtml: string | null;
  date: number;
  unread: boolean;
  hasAttachments: boolean;
}

export interface ThreadDetail {
  thread: ThreadSummary;
  messages: Message[];
}

export interface SearchHit {
  threadId: string;
  messageId: string;
  subject: string;
  sender: string;
  snippet: string;
  date: number;
}

export interface Bootstrap {
  accounts: Account[];
  folders: Folder[];
}

export interface ThreadFilter {
  accountId: string | null;
  view: string;
  unreadOnly: boolean;
  starredOnly: boolean;
  limit: number;
  offset: number;
}
