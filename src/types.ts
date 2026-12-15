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
  username: string;
  imapHost: string;
  imapPort: number;
  imapSecurity: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: string;
  lastSyncAt: number;
}

export interface NewAccountInput {
  name: string;
  email: string;
  password: string;
  username?: string | null;
  imapHost: string;
  imapPort: number;
  imapSecurity: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: string;
}

export interface SyncReport {
  accountId: string;
  email: string;
  fetched: number;
  inboxTotal: number;
  folders: number;
  error: string | null;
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
  /** Unix ms until the thread stays snoozed, 0 when not snoozed. */
  snoozedUntil: number;
  /** Local "done": hidden from the inbox, lives in Archive. */
  archived: boolean;
  trashed: boolean;
}

export interface Attachment {
  id: string;
  filename: string;
  mime: string;
  size: number;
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
  /** False while only the header is loaded; the reader fetches the body. */
  bodyLoaded?: boolean;
  date: number;
  unread: boolean;
  hasAttachments: boolean;
  attachments: Attachment[];
  listUnsubscribe?: string | null;
  listUnsubscribePost?: string | null;
}

export interface MessageBody {
  id: string;
  bodyText: string;
  bodyHtml: string | null;
}

export interface ThreadDetail {
  thread: ThreadSummary;
  messages: Message[];
}

export interface OutgoingMessage {
  accountId: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: string;
  threadId?: string;
  attachments: string[];
}

export interface SearchHit {
  threadId: string;
  messageId: string;
  subject: string;
  sender: string;
  snippet: string;
  date: number;
}

export interface AccountViewCount {
  accountId: string;
  view: string;
  unread: number;
  total: number;
}

export interface Bootstrap {
  accounts: Account[];
  folders: Folder[];
  snoozed: number;
  accountViews: AccountViewCount[];
}

export interface ThreadFilter {
  accountId: string | null;
  view: string;
  unreadOnly: boolean;
  starredOnly: boolean;
  hideArchived: boolean;
  limit: number;
  offset: number;
}

export interface Rule {
  id: string;
  accountId: string | null;
  name: string;
  field: "from" | "subject" | "to";
  value: string;
  action: "archive" | "trash" | "read" | "star";
  enabled: boolean;
  position: number;
}

export interface NewRule {
  accountId: string | null;
  name: string;
  field: string;
  value: string;
  action: string;
}

export interface PersonSuggestion {
  email: string;
  name: string;
  sent: number;
  received: number;
  lastSeen: number;
}

/** One message in the address-book history for a contact. */
export interface ContactMessage {
  threadId: string;
  messageId: string;
  subject: string;
  snippet: string;
  date: number;
  unread: boolean;
}
