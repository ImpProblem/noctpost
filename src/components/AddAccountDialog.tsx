import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { openExternal } from "../lib/open";
import { useMail } from "../state/store";
import type { NewAccountInput } from "../types";
import { Icon } from "./Icon";

const EMPTY = {
  provider: "custom" as Provider,
  name: "",
  email: "",
  password: "",
  imapHost: "imap.spaceweb.ru",
  imapPort: "993",
  smtpHost: "smtp.spaceweb.ru",
  smtpPort: "465",
};

type Provider = "custom" | "yandex" | "mailru" | "gmail";

const PRESETS: Record<
  Provider,
  {
    label: string;
    hint: string;
    imapHost: string;
    imapPort: string;
    smtpHost: string;
    smtpPort: string;
  }
> = {
  custom: {
    label: "Другой (вручную)",
    hint: "SSL/TLS. Серверы и порты укажите вручную.",
    imapHost: "",
    imapPort: "993",
    smtpHost: "",
    smtpPort: "465",
  },
  yandex: {
    label: "Яндекс Почта",
    hint: "Включите IMAP в Яндексе и создайте пароль приложения.",
    imapHost: "imap.yandex.ru",
    imapPort: "993",
    smtpHost: "smtp.yandex.ru",
    smtpPort: "465",
  },
  mailru: {
    label: "Mail.ru",
    hint: "Включите IMAP в Mail.ru и создайте пароль приложения.",
    imapHost: "imap.mail.ru",
    imapPort: "993",
    smtpHost: "smtp.mail.ru",
    smtpPort: "465",
  },
  gmail: {
    label: "Gmail",
    hint: "Нужен пароль приложения: обычный пароль Google для IMAP не подойдёт.",
    imapHost: "imap.gmail.com",
    imapPort: "993",
    smtpHost: "smtp.gmail.com",
    smtpPort: "465",
  },
};

export function AddAccountDialog() {
  const open = useMail((s) => s.addOpen);
  const setOpen = useMail((s) => s.setAddOpen);
  const sync = useMail((s) => s.sync);
  const pushToast = useMail((s) => s.pushToast);

  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const emailRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setForm(EMPTY);
    setError("");
    setBusy(false);
    const id = window.setTimeout(() => emailRef.current?.focus(), 30);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, setOpen]);

  if (!open) return null;

  const update = (key: keyof typeof EMPTY) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setForm((prev) => ({ ...prev, [key]: event.target.value }));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const email = form.email.trim();
    // Google shows app passwords with spaces ("abcd efgh ijkl mnop");
    // IMAP expects the 16 letters without them.
    const password =
      form.provider === "gmail" ? form.password.replace(/\s+/g, "") : form.password;
    if (!email.includes("@") || password.length === 0 || !form.imapHost.trim()) {
      setError("Нужны адрес, пароль и IMAP-сервер");
      return;
    }

    const input: NewAccountInput = {
      name: form.name.trim() || email.split("@")[0],
      email,
      password,
      imapHost: form.imapHost.trim(),
      imapPort: Number(form.imapPort) || 993,
      imapSecurity: "tls",
      smtpHost: form.smtpHost.trim(),
      smtpPort: Number(form.smtpPort) || 465,
      smtpSecurity: "tls",
    };

    setBusy(true);
    setError("");
    try {
      await api.addAccount(input);
      setOpen(false);
      pushToast("Аккаунт добавлен");
      void sync();
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="dialog-overlay" onMouseDown={() => setOpen(false)}>
      <form className="dialog" onSubmit={submit} onMouseDown={(e) => e.stopPropagation()}>
        <div className="dialog-head">
          <div className="dialog-icon">
            <Icon name="plus" size={18} />
          </div>
          <div>
            <div className="dialog-title">Добавить аккаунт</div>
            <div className="dialog-sub">
              IMAP и SMTP. Пароль хранится в системном Keychain, не в базе.
            </div>
          </div>
        </div>

        <div className="dialog-body">
          <div className="field">
            <label htmlFor="acc-provider">Сервис</label>
            <select
              id="acc-provider"
              value={form.provider}
              onChange={(event) => {
                const provider = event.target.value as Provider;
                const preset = PRESETS[provider];
                setForm((prev) => ({
                  ...prev,
                  provider,
                  ...(provider === "custom"
                    ? {}
                    : {
                        imapHost: preset.imapHost,
                        imapPort: preset.imapPort,
                        smtpHost: preset.smtpHost,
                        smtpPort: preset.smtpPort,
                      }),
                }));
              }}
            >
              {(Object.keys(PRESETS) as Provider[]).map((provider) => (
                <option key={provider} value={provider}>
                  {PRESETS[provider].label}
                </option>
              ))}
            </select>
          </div>

          <div className="dialog-note">
            <Icon name="bolt" size={12} />
            {PRESETS[form.provider].hint}
          </div>

          {form.provider === "gmail" && (
            <div className="gmail-steps">
              <ol>
                <li>
                  Откройте{" "}
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => void openExternal("https://myaccount.google.com/apppasswords")}
                  >
                    пароли приложений Google
                  </button>{" "}
                  и включите двухэтапную проверку, если ещё не включена.
                </li>
                <li>Создайте пароль приложения для noctpost и скопируйте 16 символов.</li>
                <li>Вставьте его в поле «Пароль» ниже — пробелы можно не убирать.</li>
              </ol>
            </div>
          )}

          <div className="form-row">
            <div className="field">
              <label htmlFor="acc-name">Название</label>
              <input
                id="acc-name"
                value={form.name}
                onChange={update("name")}
                placeholder="Студия"
                spellCheck={false}
              />
            </div>
            <div className="field">
              <label htmlFor="acc-email">Почта</label>
              <input
                id="acc-email"
                ref={emailRef}
                value={form.email}
                onChange={update("email")}
                placeholder="mail@example.ru"
                autoComplete="off"
                spellCheck={false}
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="acc-password">
              {form.provider === "gmail" ? "Пароль приложения" : "Пароль"}
            </label>
            <input
              id="acc-password"
              type="password"
              value={form.password}
              onChange={update("password")}
              placeholder={
                form.provider === "gmail" ? "16 символов из Google" : "пароль от ящика"
              }
              autoComplete="new-password"
            />
          </div>

          <div className="form-row">
            <div className="field">
              <label htmlFor="imap-host">IMAP</label>
              <input
                id="imap-host"
                value={form.imapHost}
                onChange={update("imapHost")}
                spellCheck={false}
              />
            </div>
            <div className="field">
              <label htmlFor="imap-port">Порт</label>
              <input
                id="imap-port"
                value={form.imapPort}
                onChange={update("imapPort")}
                inputMode="numeric"
              />
            </div>
          </div>

          <div className="form-row">
            <div className="field">
              <label htmlFor="smtp-host">SMTP</label>
              <input
                id="smtp-host"
                value={form.smtpHost}
                onChange={update("smtpHost")}
                spellCheck={false}
              />
            </div>
            <div className="field">
              <label htmlFor="smtp-port">Порт</label>
              <input
                id="smtp-port"
                value={form.smtpPort}
                onChange={update("smtpPort")}
                inputMode="numeric"
              />
            </div>
          </div>

          <div className="dialog-note">
            <Icon name="bolt" size={12} />
            SSL/TLS на обоих портах. STARTTLS — в следующей сборке.
          </div>

          {error && <div className="dialog-error">{error}</div>}

          {form.provider === "gmail" && (
            <details className="gmail-oauth">
              <summary>Войти через Google (OAuth)</summary>
              <div className="dialog-note">
                Работает только для аккаунтов, добавленных в тестировщики Google
                Cloud. Для всех остальных — пароль приложения выше.
              </div>
              <button
                type="button"
                className="btn gmail-connect"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError("");
                  try {
                    await api.gmailAuth();
                    setOpen(false);
                    pushToast("Gmail подключён");
                    void sync();
                  } catch (cause) {
                    setError(String(cause));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Войти через Google
              </button>
            </details>
          )}
        </div>

        <div className="dialog-actions">
          <button type="button" className="btn" onClick={() => setOpen(false)}>
            Отмена
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? "Проверяем IMAP…" : "Добавить"}
          </button>
        </div>
      </form>
    </div>
  );
}
