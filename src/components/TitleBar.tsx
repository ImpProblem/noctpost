import { useMail } from "../state/store";
import { Icon, LogoMark } from "./Icon";

export function TitleBar() {
  const accounts = useMail((s) => s.accounts);
  const setPaletteOpen = useMail((s) => s.setPaletteOpen);

  return (
    <header className="titlebar">
      <div className="titlebar-brand">
        <LogoMark size={24} />
        <span className="brand-name">noctpost</span>
        <span className="brand-sub">beta</span>
      </div>

      <button
        className="titlebar-search"
        onClick={() => setPaletteOpen(true)}
        title="Поиск по почте и команды"
      >
        <Icon name="search" size={14} />
        <span className="grow">Поиск по почте и команды</span>
        <kbd>⌘K</kbd>
      </button>

      <div className="titlebar-right">
        <span className="sync-pill">
          <span className="sync-dot" />
          Синхронизировано
        </span>
        <div className="account-dots">
          {accounts.map((account) => (
            <span
              key={account.id}
              className="account-dot"
              style={{ background: account.color }}
              title={account.email}
            >
              {account.name.slice(0, 1).toUpperCase()}
            </span>
          ))}
        </div>
      </div>
    </header>
  );
}
