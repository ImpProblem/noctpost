import { api, isTauri } from "./api";

/**
 * Hand a URL to the system browser. In the desktop app this goes through a
 * Rust command, because window.open inside a sandboxed message frame does
 * nothing on macOS and a JS plugin chunk may not load there.
 */
export async function openExternal(url: string): Promise<void> {
  if (!isTauri) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  try {
    await api.openExternal(url);
  } catch (error) {
    console.error("не удалось открыть ссылку", error);
    // Surface the failure instead of a click that silently does nothing.
    const { useMail } = await import("../state/store");
    useMail.getState().pushToast("Не удалось открыть ссылку");
  }
}
