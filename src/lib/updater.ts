import { check, type DownloadEvent, type Update } from "@tauri-apps/plugin-updater";
import { api, isTauri } from "./api";

let pending: Update | null = null;

export interface AvailableUpdate {
  version: string;
  notes: string;
}

export async function checkForUpdate(): Promise<AvailableUpdate | null> {
  if (!isTauri) return null;
  // A new check replaces the resource; release the old one explicitly.
  if (pending) {
    try {
      await pending.close();
    } catch {
      // already closed or failed, nothing to clean up
    }
    pending = null;
  }
  pending = await check();
  if (!pending) return null;
  return { version: pending.version, notes: pending.body ?? "" };
}

export async function downloadUpdate(
  onProgress: (percent: number | null) => void,
): Promise<void> {
  if (!pending) throw new Error("обновление не найдено");
  let total = 0;
  let received = 0;

  await pending.download((event: DownloadEvent) => {
    if (event.event === "Started") {
      total = event.data.contentLength ?? 0;
      onProgress(total ? 0 : null);
    } else if (event.event === "Progress") {
      received += event.data.chunkLength;
      onProgress(total ? Math.min(100, Math.round((received / total) * 100)) : null);
    } else if (event.event === "Finished") {
      onProgress(100);
    }
  });
}

export async function installDownloaded(): Promise<void> {
  if (!pending) throw new Error("обновление не найдено");
  // The Rust command re-checks and downloads, then installs. On macOS it
  // replaces the bundle contents instead of renaming the bundle so the Dock
  // pin keeps its identity; on other platforms it delegates to the plugin.
  await api.installUpdateNow();
}
