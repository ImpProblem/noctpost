import { useEffect } from "react";
import { AddAccountDialog } from "./components/AddAccountDialog";
import { CommandPalette } from "./components/CommandPalette";
import { Composer } from "./components/Composer";
import { EmptyWorkspace } from "./components/EmptyWorkspace";
import { LogoMark } from "./components/Icon";
import { Rail } from "./components/Rail";
import { Reader } from "./components/Reader";
import { Sidebar } from "./components/Sidebar";
import { SnoozeDialog } from "./components/SnoozeDialog";
import { StatusBar } from "./components/StatusBar";
import { ThreadList } from "./components/ThreadList";
import { Toasts } from "./components/Toasts";
import { useHotkeys } from "./hooks/useHotkeys";
import { useMail } from "./state/store";

export default function App() {
  const ready = useMail((s) => s.ready);
  const init = useMail((s) => s.init);
  const collapsed = useMail((s) => s.sidebarCollapsed);
  const view = useMail((s) => s.view);
  const folders = useMail((s) => s.folders);
  const threads = useMail((s) => s.threads);

  const inboxLike =
    view === "unified" ||
    view === "starred" ||
    folders.find((folder) => folder.id === view)?.kind === "inbox";
  const mergedEmpty = threads.length === 0 && inboxLike;

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    document.documentElement.classList.toggle("platform-mac", /Mac/i.test(navigator.userAgent));
  }, []);

  useHotkeys();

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
      <div className="window-drag" aria-hidden="true" />
      <div className="workspace">
        <Rail />
        <Sidebar />
        {mergedEmpty ? (
          <EmptyWorkspace />
        ) : (
          <>
            <ThreadList />
            <Reader />
          </>
        )}
      </div>
      <StatusBar />
      <CommandPalette />
      <AddAccountDialog />
      <SnoozeDialog />
      <Composer />
      <Toasts />
    </div>
  );
}
