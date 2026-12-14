/** Per-account signatures live in localStorage: they are a UI preference. */
const PREFIX = "noct.signature.";

export function loadSignature(accountId: string): string {
  try {
    return localStorage.getItem(PREFIX + accountId) ?? "";
  } catch {
    return "";
  }
}

export function saveSignature(accountId: string, value: string): void {
  try {
    const trimmed = value.replace(/\s+$/, "");
    if (trimmed.trim()) localStorage.setItem(PREFIX + accountId, trimmed);
    else localStorage.removeItem(PREFIX + accountId);
  } catch {
    // private mode, ignore
  }
}
