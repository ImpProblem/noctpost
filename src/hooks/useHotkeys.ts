import { useEffect } from "react";
import { threadArchived, useMail } from "../state/store";

/**
 * Global keyboard layer. Letter shortcuts are matched by physical key
 * (`event.code`), so they work with any keyboard layout — Russian included.
 */
export function useHotkeys() {
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const state = useMail.getState();
      const target = event.target as HTMLElement | null;
      const typing =
        !!target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      const meta = event.metaKey || event.ctrlKey;
      const code = event.code;

      if (meta && code === "KeyK") {
        event.preventDefault();
        state.setPaletteOpen(!state.paletteOpen);
        return;
      }
      if (meta && code === "KeyR") {
        event.preventDefault();
        void state.sync();
        return;
      }
      if (meta && code === "Comma") {
        event.preventDefault();
        state.openSettings();
        return;
      }
      if (typing || state.paletteOpen || state.snoozeOpen || (state.composer && !state.composerMinimized)) return;
      // An open context menu owns the next key, Escape included.
      if (state.contextMenu) return;
      if (meta) {
        const digit = /^Digit([1-7])$/.exec(code);
        if (digit) {
          event.preventDefault();
          const views = ["unified", "snoozed", "starred", "drafts", "sent", "archive", "trash"];
          void state.setView(views[Number(digit[1]) - 1]);
          return;
        }
      }
      // Mail shortcuts must not touch hidden mail while contacts are open.
      if (state.workspaceTab !== "mail") return;
      if (meta && code === "KeyT") {
        event.preventDefault();
        void state.openTab();
        return;
      }
      if (meta && code === "KeyW") {
        event.preventDefault();
        void state.closeTab();
        return;
      }
      if (meta && code === "KeyZ") {
        event.preventDefault();
        void state.undoLast();
        return;
      }
      if (meta && code === "KeyA") {
        event.preventDefault();
        state.selectAll();
        return;
      }
      if (meta || event.altKey) return;

      switch (code) {
        case "KeyC":
          event.preventDefault();
          state.openComposer("new");
          break;
        case "KeyR":
          if (state.selectedId) {
            event.preventDefault();
            state.openComposer("reply", state.selectedId);
          }
          break;
        case "KeyA":
          if (state.selectedId) {
            event.preventDefault();
            state.openComposer("replyAll", state.selectedId);
          }
          break;
        case "KeyF":
          if (state.selectedId) {
            event.preventDefault();
            state.openComposer("forward", state.selectedId);
          }
          break;
        case "KeyJ":
          event.preventDefault();
          if (event.shiftKey) void state.extendSelection(1);
          else state.step(1);
          break;
        case "KeyK":
          event.preventDefault();
          if (event.shiftKey) void state.extendSelection(-1);
          else state.step(-1);
          break;
        case "KeyE":
          if (state.selection.length > 0) {
            event.preventDefault();
            const allArchived = state.selection.every((id) => {
              const thread = state.threads.find((item) => item.id === id);
              return thread ? threadArchived(thread) : false;
            });
            void state.bulk(allArchived ? "inbox" : "archive");
          } else if (state.selectedId) {
            event.preventDefault();
            const thread =
              state.threads.find((item) => item.id === state.selectedId) ??
              (state.detail?.thread.id === state.selectedId ? state.detail.thread : null);
            if (thread && threadArchived(thread)) void state.unarchive(state.selectedId);
            else void state.archive(state.selectedId);
          }
          break;
        case "KeyS":
          if (state.selection.length > 0) {
            event.preventDefault();
            void state.bulk("star");
          } else if (state.selectedId) {
            event.preventDefault();
            void state.toggleStar(state.selectedId);
          }
          break;
        case "KeyU":
          if (state.selection.length > 0) {
            event.preventDefault();
            void state.bulk("read");
          } else if (state.selectedId) {
            event.preventDefault();
            void state.toggleRead(state.selectedId);
          }
          break;
        case "KeyL":
          event.preventDefault();
          state.openSnooze();
          break;
        case "Slash":
          event.preventDefault();
          state.setPaletteOpen(true);
          break;
        case "Escape":
          if (state.selection.length > 0) state.clearSelection();
          else if (state.selectedId) state.select(null);
          break;
        default:
          break;
      }
    };

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
}
