import { useEffect, useRef, useState } from "react";
import { useMail } from "../state/store";
import { Icon } from "./Icon";

/**
 * Asks for an IMAP/SMTP password only when a sync actually fails. The entered
 * password is verified against the server and then kept in the Keychain until
 * the next auth error.
 */
export function PasswordPrompt() {
  const prompt = useMail((s) => s.passwordPrompt);
  const close = useMail((s) => s.closePasswordPrompt);
  const setAccountPassword = useMail((s) => s.setAccountPassword);

  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!prompt) return;
    setValue("");
    setError(null);
    setBusy(false);
    const id = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(id);
  }, [prompt?.accountId]);

  if (!prompt) return null;

  const submit = async () => {
    if (busy || !value.trim()) return;
    setBusy(true);
    setError(null);
    const failure = await setAccountPassword(prompt.accountId, value);
    setBusy(false);
    if (failure) {
      setError(failure);
      return;
    }
    close();
  };

  return (
    <div className="dialog-overlay" onMouseDown={close}>
      <div
        className="dialog password-dialog"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="dialog-head">
          <div className="dialog-icon">
            <Icon name="key" size={17} />
          </div>
          <div style={{ flex: 1 }}>
            <div className="dialog-title">Нужен пароль</div>
            <div className="dialog-sub">{prompt.email}</div>
          </div>
          <button className="icon-btn" data-tip="Закрыть (Esc)" onClick={close}>
            <Icon name="x" size={14} />
          </button>
        </div>

        <div className="dialog-body">
          <label className="field">
            <span>Пароль для входа</span>
            <input
              ref={inputRef}
              type="password"
              value={value}
              placeholder="пароль IMAP / SMTP"
              autoComplete="current-password"
              onChange={(event) => setValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void submit();
                if (event.key === "Escape") close();
              }}
            />
          </label>
          <div className="dialog-note">
            <Icon name="bolt" size={12} />
            Пароль сохранится в Keychain и не меняет пароль на сервере.
          </div>
          {error && <div className="dialog-error">{error}</div>}
        </div>

        <div className="dialog-actions">
          <button className="btn" onClick={close}>
            Отмена
          </button>
          <button
            className="btn primary"
            disabled={busy || !value.trim()}
            onClick={() => void submit()}
          >
            {busy ? "Проверяем…" : "Сохранить и синхронизировать"}
          </button>
        </div>
      </div>
    </div>
  );
}
