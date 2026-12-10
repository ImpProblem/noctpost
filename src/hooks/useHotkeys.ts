import { useEffect } from "react";
import { useMail } from "../state/store";

/**
 * Global keyboard layer. Everything that matters is reachable without a mouse:
 * j/k move, e archive, s star, u read/unread, / or ⌘K palette.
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

      if (meta && event.key.toLowerCase() === "k") {
        event.preventDefault();
        state.setPaletteOpen(!state.paletteOpen);
        return;
      }
      if (meta && event.key.toLowerCase() === "r") {
        event.preventDefault();
        void state.reload();
        return;
      }
      if (typing || state.paletteOpen) return;
      if (meta || event.altKey) return;

      switch (event.key) {
        case "j":
          event.preventDefault();
          state.step(1);
          break;
        case "k":
          event.preventDefault();
          state.step(-1);
          break;
        case "e":
          if (state.selectedId) {
            event.preventDefault();
            void state.archive(state.selectedId);
          }
          break;
        case "s":
          if (state.selectedId) {
            event.preventDefault();
            void state.toggleStar(state.selectedId);
          }
          break;
        case "u":
          if (state.selectedId) {
            event.preventDefault();
            void state.toggleRead(state.selectedId);
          }
          break;
        case "/":
          event.preventDefault();
          state.setPaletteOpen(true);
          break;
        case "Escape":
          if (state.selectedId) state.select(null);
          break;
        default:
          break;
      }
    };

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
}
