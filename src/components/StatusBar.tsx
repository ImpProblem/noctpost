import { useMail } from "../state/store";

export function StatusBar() {
  const accounts = useMail((s) => s.accounts);
  const folders = useMail((s) => s.folders);
  const syncing = useMail((s) => s.syncing);
  const unread = folders.filter((f) => f.kind === "inbox").reduce((sum, f) => sum + f.unread, 0);

  return (
    <footer className="statusbar">
      <span className={`sync-dot${syncing ? " syncing" : ""}`} />
      <span>
        {syncing ? "Синхронизация…" : "Синхронизировано"} · {accounts.length}{" "}
        {accounts.length === 1 ? "аккаунт" : accounts.length < 5 ? "аккаунта" : "аккаунтов"} ·{" "}
        {unread} непрочитанных
      </span>
      <div className="status-right">
        <span>
          <kbd>J</kbd> <kbd>K</kbd> навигация
        </span>
        <span>
          <kbd>⇧J</kbd> диапазон
        </span>
        <span>
          <kbd>⌘A</kbd> всё
        </span>
        <span>
          <kbd>C</kbd> написать
        </span>
        <span>
          <kbd>E</kbd> архив
        </span>
        <span>
          <kbd>L</kbd> отложить
        </span>
        <span>
          <kbd>S</kbd> избранное
        </span>
        <span>
          <kbd>U</kbd> прочитано
        </span>
        <span>
          <kbd>⌘Z</kbd> отменить
        </span>
        <span>
          <kbd>⌘K</kbd> команды
        </span>
      </div>
    </footer>
  );
}
