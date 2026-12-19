import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { AddAccountDialog } from "./components/AddAccountDialog";
import { CommandPalette } from "./components/CommandPalette";
import { ContextMenu } from "./components/ContextMenu";
import { Composer } from "./components/Composer";
import { ComposerCloseConfirm } from "./components/ComposerCloseConfirm";
import { ContactsView } from "./components/ContactsView";
import { EmptyWorkspace } from "./components/EmptyWorkspace";
import { LogoMark } from "./components/Icon";
import { PaneResizer } from "./components/PaneResizer";
import { PasswordPrompt } from "./components/PasswordPrompt";
import { Reader } from "./components/Reader";
import { RulesDialog } from "./components/RulesDialog";
import { SettingsDialog } from "./components/SettingsDialog";
import { Sidebar } from "./components/Sidebar";
import { SnoozeDialog } from "./components/SnoozeDialog";
import { StatusBar } from "./components/StatusBar";
import { ThreadList } from "./components/ThreadList";
import { Toasts } from "./components/Toasts";
import { TooltipLayer } from "./components/TooltipLayer";
import { useHotkeys } from "./hooks/useHotkeys";
import { isTauri } from "./lib/api";
import { playNewMailSound, primeNewMailSound } from "./lib/notify-sound";
import { useMail } from "./state/store";

export default function App() {
  const ready = useMail((s) => s.ready);
  const init = useMail((s) => s.init);
  const collapsed = useMail((s) => s.sidebarCollapsed);
  const workspaceTab = useMail((s) => s.workspaceTab);
  const mergedEmpty = useMail((s) => {
    if (s.threads.length > 0) return false;
    if (s.view === "unified" || s.view === "starred") return true;
    return s.folders.find((folder) => folder.id === s.view)?.kind === "inbox";
  });

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    document.documentElement.classList.toggle("platform-mac", /Mac/i.test(navigator.userAgent));
  }, []);

  // In native fullscreen macOS hides the traffic lights until hover; the top
  // inset can collapse so mail starts at the very top of the window.
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;

    if (!isTauri) {
      const sync = () =>
        document.documentElement.classList.toggle(
          "window-fullscreen",
          Boolean(document.fullscreenElement),
        );
      sync();
      document.addEventListener("fullscreenchange", sync);
      return () => document.removeEventListener("fullscreenchange", sync);
    }

    const sync = async () => {
      const fullscreen = await getCurrentWindow()
        .isFullscreen()
        .catch(() => false);
      if (!disposed) {
        document.documentElement.classList.toggle("window-fullscreen", fullscreen);
      }
    };

    void sync();
    void getCurrentWindow()
      .onResized(() => void sync())
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  // Unlock audio on the first real interaction, so the later chime is not blocked.
  useEffect(() => {
    const unlock = () => primeNewMailSound();
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  // Closing the window keeps the client alive on macOS: IDLE continues and
  // notifications keep working. ⌘Q still quits the app.
  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void getCurrentWindow()
      .onCloseRequested(async (event) => {
        const state = useMail.getState();
        if (!/Mac/i.test(navigator.userAgent) || !state.backgroundEnabled) return;
        event.preventDefault();
        await getCurrentWindow().hide();
        try {
          if (!localStorage.getItem("noct.bgHint")) {
            localStorage.setItem("noct.bgHint", "1");
            state.pushToast("noctpost остаётся в фоне. ⌘Q — выйти совсем");
          }
        } catch {
          // private mode, ignore
        }
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  // IMAP IDLE: the Rust side pushes this when any inbox changes.
  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    let timer: number | undefined;

    let lastNotified: { id: string; at: number } | null = null;

    void listen<string>("mail:changed", () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(async () => {
        const state = useMail.getState();
        const before = state.folders
          .filter((folder) => folder.kind === "inbox")
          .reduce((sum, folder) => sum + folder.unread, 0);
        await state.reload();
        const after = useMail
          .getState()
          .folders.filter((folder) => folder.kind === "inbox")
          .reduce((sum, folder) => sum + folder.unread, 0);
        if (after <= before) return;

        const fresh = useMail.getState().threads.find((thread) => thread.unread);
        if (!fresh) return;

        // Only a genuinely new message deserves a sound. A sync that simply
        // re-reports an old unread thread must stay silent.
        const now = Date.now();
        const recent = now - fresh.lastMessageAt < 10 * 60_000;
        const duplicate =
          lastNotified?.id === fresh.id && now - lastNotified.at < 5 * 60_000;
        if (!recent || duplicate) return;
        lastNotified = { id: fresh.id, at: now };

        const accountName = state.accounts.find((account) => account.id === fresh.accountId)?.name;
        state.pushToast(accountName ? `Новое письмо · ${accountName}` : "Новое письмо");

        const enabled = useMail.getState().notificationsEnabled;
        const focused = await getCurrentWindow()
          .isFocused()
          .catch(() => false);
        if (!enabled || focused) return;

        if (enabled && useMail.getState().soundEnabled) playNewMailSound();

        void (async () => {
          let granted = await isPermissionGranted();
          if (!granted) granted = (await requestPermission()) === "granted";
          if (granted) {
            sendNotification({
              title: fresh.participants[0]?.name || fresh.participants[0]?.email || "noctpost",
              body: fresh.subject,
            });
          }
        })();
      }, 700);
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      unlisten?.();
      if (timer) window.clearTimeout(timer);
    };
  }, []);

  // Background Gmail failures used to be swallowed by the watcher; surface
  // them as a throttled toast so "mail stopped arriving" is visible.
  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    const lastShown = new Map<string, number>();
    void listen<{ email?: string; error?: string }>("sync:error", (event) => {
      const email = event.payload?.email || "Gmail";
      const now = Date.now();
      if (now - (lastShown.get(email) ?? 0) < 300_000) return;
      lastShown.set(email, now);
      const reason = String(event.payload?.error || "ошибка синхронизации")
        .replace(/\s+/g, " ")
        .slice(0, 160);
      useMail.getState().pushToast(`Почта ${email}: ${reason}`);
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useHotkeys();

  // No WebView context menu (Reload/Inspect) anywhere except text fields.
  useEffect(() => {
    const handler = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable='true']")) return;
      event.preventDefault();
    };
    document.addEventListener("contextmenu", handler);
    return () => document.removeEventListener("contextmenu", handler);
  }, []);

  // Escape belongs to the topmost dialog, not to native fullscreen. When no
  // dialog is open it falls through to the list shortcut (clear selection).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const state = useMail.getState();
      const hasDialog = Boolean(
        state.composerCloseConfirm ||
          state.contextMenu ||
          state.passwordPrompt ||
          state.snoozeOpen ||
          state.rulesOpen ||
          state.addOpen ||
          state.accountDelete ||
          state.settingsOpen ||
          state.paletteOpen ||
          state.composer,
      );
      const hasListTarget = state.selection.length > 0 || Boolean(state.selectedId);
      const fullscreen = document.documentElement.classList.contains("window-fullscreen");
      if (!hasDialog && !hasListTarget && !fullscreen) return;
      event.preventDefault();
      event.stopImmediatePropagation();

      if (!hasDialog && !hasListTarget) return;

      if (!hasDialog) {
        if (state.selection.length > 0) state.clearSelection();
        else void state.select(null);
        return;
      }

      if (state.composerCloseConfirm) {
        state.cancelCloseComposer();
      } else if (state.contextMenu) {
        state.closeContextMenu();
      } else if (state.passwordPrompt) {
        state.closePasswordPrompt();
      } else if (state.snoozeOpen) {
        state.closeSnooze();
      } else if (state.rulesOpen) {
        state.closeRules();
      } else if (state.addOpen) {
        state.setAddOpen(false);
      } else if (state.accountDelete) {
        state.cancelAccountDelete();
      } else if (state.settingsOpen) {
        state.closeSettings();
      } else if (state.paletteOpen) {
        state.setPaletteOpen(false);
      } else if (state.composer) {
        if (state.composerMinimized) state.setComposerMinimized(false);
        else state.requestCloseComposer();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const unreadBadge = useMail((s) =>
    s.folders.filter((folder) => folder.kind === "inbox").reduce((sum, folder) => sum + folder.unread, 0),
  );

  // Dock badge: the number of unread inbox messages.
  useEffect(() => {
    if (!isTauri) return;
    void getCurrentWindow()
      .setBadgeCount(unreadBadge > 0 ? unreadBadge : undefined)
      .catch(() => undefined);
  }, [unreadBadge]);

  if (!ready) {
    return (
      <div className="boot">
        <LogoMark size={40} />
        <div className="boot-title">noctpost</div>
        <div className="boot-hint">Открываем почту…</div>
      </div>
    );
  }

  return (
    <div className={`app-shell${collapsed ? " sidebar-collapsed" : ""}`}>
      <div className="window-drag" data-tauri-drag-region aria-hidden="true" />
      {!isTauri && (
        <div className="traffic-preview" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
      )}
      <div className="workspace">
        <Sidebar />
        {workspaceTab === "contacts" ? (
          <ContactsView />
        ) : mergedEmpty ? (
          <EmptyWorkspace />
        ) : (
          <>
            <ThreadList />
            <PaneResizer />
            <Reader />
          </>
        )}
      </div>
      <StatusBar />
      <CommandPalette />
      <SnoozeDialog />
      <RulesDialog />
      <SettingsDialog />
      <AddAccountDialog />
      <PasswordPrompt />
      <Composer />
      <ComposerCloseConfirm />
      <Toasts />
      <ContextMenu />
      <TooltipLayer />
    </div>
  );
}
