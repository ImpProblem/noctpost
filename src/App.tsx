import { useEffect } from "react";
import { CommandPalette } from "./components/CommandPalette";
import { LogoMark } from "./components/Icon";
import { Rail } from "./components/Rail";
import { Reader } from "./components/Reader";
import { Sidebar } from "./components/Sidebar";
import { StatusBar } from "./components/StatusBar";
import { ThreadList } from "./components/ThreadList";
import { TitleBar } from "./components/TitleBar";
import { Toasts } from "./components/Toasts";
import { useHotkeys } from "./hooks/useHotkeys";
import { useMail } from "./state/store";

export default function App() {
  const ready = useMail((s) => s.ready);
  const init = useMail((s) => s.init);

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
    <div className="app-shell">
      <TitleBar />
      <div className="workspace">
        <Rail />
        <Sidebar />
        <ThreadList />
        <Reader />
      </div>
      <StatusBar />
      <CommandPalette />
      <Toasts />
    </div>
  );
}
