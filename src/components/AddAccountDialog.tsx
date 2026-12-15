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

const PROVIDER_ORDER: Provider[] = ["gmail", "yandex", "mailru", "custom"];

const PROVIDER_SHORT: Record<Provider, string> = {
  gmail: "Gmail",
  yandex: "Яндекс",
  mailru: "Mail.ru",
  custom: "Другой",
};

function ProviderLogo({ provider }: { provider: Provider }) {
  if (provider === "gmail") {
    return (
      <svg viewBox="0 0 48 48" width="42" height="42" aria-hidden="true">
        <rect x="2" y="11" width="44" height="26" rx="4" fill="#ffffff" />
        <path
          fill="#4285f4"
          d="M4.5 37h7.5V22.75L2 16.75v17.25C2 35.65 3.1 37 4.5 37z"
        />
        <path
          fill="#34a853"
          d="M36 37h7.5c1.4 0 2.5-1.35 2.5-3V16.75l-10 6V37z"
        />
        <path
          fill="#fbbc04"
          d="M36 11.5v11.25L46 16.75v-3c0-4.35-4.95-6.75-8.4-4.05L36 11.5z"
        />
        <path
          fill="#ea4335"
          d="M12 22.75V11.5l12 9 12-9v11.25l-12 9-12-9z"
        />
      </svg>
    );
  }
  if (provider === "yandex") {
    return (
      <svg viewBox="0 0 48 48" width="42" height="42" aria-hidden="true">
        <rect x="6" y="6" width="36" height="36" rx="8" fill="#ffffff" />
        <text
          x="24"
          y="33"
          textAnchor="middle"
          fontFamily="Arial, Helvetica, sans-serif"
          fontSize="25"
          fontWeight="700"
          fill="#fc3f1d"
        >
          Я
        </text>
      </svg>
    );
  }
  if (provider === "mailru") {
    return (
      <svg viewBox="0 0 48 48" width="42" height="42" aria-hidden="true">
        <rect x="6" y="6" width="36" height="36" rx="8" fill="#005ff9" />
        <text
          x="24"
          y="33"
          textAnchor="middle"
          fontFamily="Arial, Helvetica, sans-serif"
          fontSize="26"
          fontWeight="700"
          fill="#ffffff"
        >
          @
        </text>
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 48 48" width="42" height="42" aria-hidden="true" fill="none">
      <rect x="6" y="6" width="36" height="36" rx="8" fill="rgba(255,255,255,0.08)" />
      <rect
        x="13"
        y="16"
        width="22"
        height="16"
        rx="4"
        stroke="currentColor"
        strokeWidth="2.2"
      />
      <path
        d="m14 18 10 7.5L34 18"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function AddAccountDialog() {
  const open = useMail((s) => s.addOpen);
  const setOpen = useMail((s) => s.setAddOpen);
  const sync = useMail((s) => s.sync);
  const pushToast = useMail((s) => s.pushToast);

  const [form, setForm] = useState(EMPTY);
  const [step, setStep] = useState<"provider" | "form">("provider");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const emailRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setForm(EMPTY);
    setStep("provider");
    setError("");
    setBusy(false);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [open, setOpen]);

  useEffect(() => {
    if (!open || step !== "form") return;
    const id = window.setTimeout(() => emailRef.current?.focus(), 30);
    return () => window.clearTimeout(id);
  }, [open, step]);

  if (!open) return null;

  const update = (key: keyof typeof EMPTY) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setForm((prev) => ({ ...prev, [key]: event.target.value }));

  const chooseProvider = (provider: Provider) => {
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
    setStep("form");
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || step !== "form") return;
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
              {step === "provider"
                ? "Выберите почтовый сервис — серверы и порты подставим сами."
                : "IMAP и SMTP. Пароль хранится в системном Keychain, не в базе."}
            </div>
          </div>
        </div>

        <div className="dialog-body">
          {step === "provider" ? (
            <div className="provider-grid" role="radiogroup" aria-label="Сервис">
              {PROVIDER_ORDER.map((provider) => (
                <button
                  key={provider}
                  type="button"
                  role="radio"
                  aria-checked={false}
                  className="provider-tile"
                  onClick={() => chooseProvider(provider)}
                >
                  <span className="provider-logo">
                    <ProviderLogo provider={provider} />
                  </span>
                  <span className="provider-name">{PROVIDER_SHORT[provider]}</span>
                </button>
              ))}
            </div>
          ) : (
            <>
          <div className="provider-chosen">
            <span className="provider-chosen-logo">
              <ProviderLogo provider={form.provider} />
            </span>
            <div className="provider-chosen-text">
              <div className="provider-chosen-name">{PROVIDER_SHORT[form.provider]}</div>
              <div className="dialog-note">
                <Icon name="bolt" size={12} />
                {PRESETS[form.provider].hint}
              </div>
            </div>
            <button type="button" className="chip" onClick={() => setStep("provider")}>
              Сменить
            </button>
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
            </>
          )}
        </div>

        <div className="dialog-actions">
          {step === "form" && (
            <button
              type="button"
              className="btn dialog-back"
              disabled={busy}
              onClick={() => {
                setError("");
                setStep("provider");
              }}
            >
              Назад
            </button>
          )}
          <button type="button" className="btn" onClick={() => setOpen(false)}>
            Отмена
          </button>
          {step === "form" && (
            <button type="submit" className="btn primary" disabled={busy}>
              {busy ? "Проверяем IMAP…" : "Добавить"}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
