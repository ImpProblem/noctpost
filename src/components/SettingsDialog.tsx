import { useState } from "react";
import { APP_VERSION } from "../lib/app-info";
import { isTauri } from "../lib/api";
import { playNewMailSound } from "../lib/notify-sound";
import { useMail } from "../state/store";
import { Icon } from "./Icon";

const SHORTCUTS: Array<[string, string]> = [
  ["J / K", "вниз / вверх"],
  ["⇧ J / ⇧ K", "выделить диапазон"],
  ["⌘ A", "выделить всё"],
  ["E", "в архив"],
  ["L", "отложить"],
  ["S", "в избранное"],
  ["U", "прочитано"],
  ["C", "новое письмо"],
  ["R / A / F", "ответ / всем / переслать"],
  ["⌘ ⏎", "отправить"],
  ["⌘ Z", "отменить действие"],
  ["⌘ K", "поиск и команды"],
  ["⌘ T", "новая вкладка"],
  ["⌘ W", "закрыть вкладку"],
  ["⌘ 1…7", "переключить папку"],
];

type SettingsTab = "accounts" | "notifications" | "keys" | "about";

const TABS: Array<{ id: SettingsTab; label: string }> = [
  { id: "accounts", label: "Аккаунты" },
  { id: "notifications", label: "Уведомления" },
  { id: "keys", label: "Клавиши" },
  { id: "about", label: "О программе" },
];

export function SettingsDialog() {
  const open = useMail((s) => s.settingsOpen);
  const close = useMail((s) => s.closeSettings);
  const accounts = useMail((s) => s.accounts);
  const removeAccount = useMail((s) => s.removeAccount);
  const setAccountPassword = useMail((s) => s.setAccountPassword);
  const updateAccount = useMail((s) => s.updateAccount);
  const reconnectGmail = useMail((s) => s.reconnectGmail);
  const importDevSecrets = useMail((s) => s.importDevSecrets);
  const sync = useMail((s) => s.sync);
  const notificationsEnabled = useMail((s) => s.notificationsEnabled);
  const setNotifications = useMail((s) => s.setNotifications);
  const updateVersion = useMail((s) => s.updateVersion);
  const updateStatus = useMail((s) => s.updateStatus);
  const updateProgress = useMail((s) => s.updateProgress);
  const updateError = useMail((s) => s.updateError);
  const checkUpdate = useMail((s) => s.checkUpdate);
  const downloadUpdate = useMail((s) => s.downloadUpdate);
  const installUpdate = useMail((s) => s.installUpdate);

  const [confirming, setConfirming] = useState<string | null>(null);
  const [tab, setTab] = useState<SettingsTab>("accounts");
  const [passwordAccount, setPasswordAccount] = useState<string | null>(null);
  const [passwordValue, setPasswordValue] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [gmailBusy, setGmailBusy] = useState(false);
  const [editAccount, setEditAccount] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({
    name: "",
    username: "",
    imapHost: "",
    imapPort: "993",
    smtpHost: "",
    smtpPort: "465",
    password: "",
  });
  const [editError, setEditError] = useState<string | null>(null);
  const [editBusy, setEditBusy] = useState(false);

  const saveEdit = async () => {
    if (!editAccount || editBusy) return;
    if (!editForm.name.trim() || !editForm.imapHost.trim()) {
      setEditError("Нужны название и IMAP-сервер");
      return;
    }
    setEditBusy(true);
    setEditError(null);
    const error = await updateAccount(editAccount, {
      name: editForm.name.trim(),
      username: editForm.username.trim() || undefined,
      imapHost: editForm.imapHost.trim(),
      imapPort: Number(editForm.imapPort) || 993,
      smtpHost: editForm.smtpHost.trim(),
      smtpPort: Number(editForm.smtpPort) || 465,
      password: editForm.password.trim() || undefined,
    });
    setEditBusy(false);
    if (error) {
      setEditError(error);
      return;
    }
    setEditAccount(null);
  };

  const editField =
    (key: keyof typeof editForm) => (event: React.ChangeEvent<HTMLInputElement>) =>
      setEditForm((prev) => ({ ...prev, [key]: event.target.value }));

  const savePassword = async () => {
    if (!passwordAccount || !passwordValue.trim() || passwordBusy) return;
    setPasswordBusy(true);
    setPasswordError(null);
    const error = await setAccountPassword(passwordAccount, passwordValue);
    setPasswordBusy(false);
    if (error) {
      setPasswordError(error);
      return;
    }
    setPasswordAccount(null);
    setPasswordValue("");
  };

  if (!open) return null;

  return (
    <div className="dialog-overlay" onMouseDown={close}>
      <div className="dialog settings" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dialog-head">
          <div className="dialog-icon">
            <Icon name="settings" size={17} />
          </div>
          <div style={{ flex: 1 }}>
            <div className="dialog-title">Настройки</div>
            <div className="dialog-sub">Аккаунты, уведомления, клавиши и сборка</div>
          </div>
          <button className="icon-btn" data-tip="Закрыть (Esc)" onClick={close}>
            <Icon name="x" size={14} />
          </button>
        </div>

        <div className="settings-tabs" role="tablist" aria-label="Разделы настроек">
          {TABS.map((item) => (
            <button
              key={item.id}
              className={`settings-tab${tab === item.id ? " active" : ""}`}
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="settings-body">
          {tab === "accounts" && (
            <div className="settings-section">
              <div className="settings-label">
                Аккаунты
                <button className="btn" onClick={() => void sync()}>
                  <Icon name="refresh" size={12} />
                  Синхронизировать все
                </button>
              </div>

              {accounts.length === 0 && (
                <div className="settings-empty">Нет подключённых аккаунтов.</div>
              )}

              {accounts.map((account) => (
                <div key={account.id}>
                  <div className="settings-account">
                    <span className="side-account-dot" style={{ background: account.color }} />
                    <div className="settings-account-text">
                      <div className="settings-account-name">{account.name}</div>
                      <div className="settings-account-email">{account.email}</div>
                    </div>
                    <span className="settings-account-provider">{account.provider}</span>
                    {account.provider !== "gmail" && (
                      <>
                        <button
                          className="icon-btn"
                          data-tip="Задать или сменить пароль"
                          onClick={() => {
                            setPasswordAccount(account.id);
                            setPasswordValue("");
                            setPasswordError(null);
                            setEditAccount(null);
                          }}
                        >
                          <Icon name="key" size={14} />
                        </button>
                        <button
                          className="icon-btn"
                          data-tip="Настройки IMAP и SMTP"
                          onClick={() => {
                            setEditAccount(account.id);
                            setEditForm({
                              name: account.name,
                              username: account.username,
                              imapHost: account.imapHost,
                              imapPort: String(account.imapPort),
                              smtpHost: account.smtpHost,
                              smtpPort: String(account.smtpPort),
                              password: "",
                            });
                            setEditError(null);
                            setPasswordAccount(null);
                          }}
                        >
                          <Icon name="pencil" size={14} />
                        </button>
                      </>
                    )}
                    {isTauri && account.provider === "gmail" && (
                      <button
                        className="icon-btn"
                        data-tip="Переподключить Google"
                        disabled={gmailBusy}
                        onClick={async () => {
                          setGmailBusy(true);
                          await reconnectGmail();
                          setGmailBusy(false);
                        }}
                      >
                        <span className={gmailBusy ? "spin" : ""}>
                          <Icon name="refresh" size={14} />
                        </span>
                      </button>
                    )}
                    <button
                      className="icon-btn"
                      data-tip="Удалить аккаунт"
                      onClick={() => {
                        if (confirming === account.id) {
                          void removeAccount(account.id);
                          setConfirming(null);
                        } else {
                          setConfirming(account.id);
                        }
                      }}
                    >
                      <Icon name={confirming === account.id ? "check" : "trash"} size={14} />
                    </button>
                  </div>

                  {passwordAccount === account.id && (
                    <>
                      <div className="settings-password">
                        <input
                          type="password"
                          autoFocus
                          value={passwordValue}
                          placeholder={`Пароль для ${account.email}`}
                          onChange={(event) => setPasswordValue(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") void savePassword();
                            if (event.key === "Escape") {
                              setPasswordAccount(null);
                              setPasswordError(null);
                            }
                          }}
                        />
                        <button
                          className="btn primary"
                          disabled={!passwordValue.trim() || passwordBusy}
                          onClick={() => void savePassword()}
                        >
                          {passwordBusy ? "Проверяем…" : "Сохранить"}
                        </button>
                        <button
                          className="btn"
                          onClick={() => {
                            setPasswordAccount(null);
                            setPasswordError(null);
                          }}
                        >
                          Отмена
                        </button>
                      </div>
                      {passwordError && (
                        <div className="dialog-error settings-password-error">{passwordError}</div>
                      )}
                    </>
                  )}

                  {editAccount === account.id && (
                    <>
                      <div className="settings-edit">
                        <label className="settings-edit-field">
                          <span>Название</span>
                          <input value={editForm.name} onChange={editField("name")} />
                        </label>
                        <label className="settings-edit-field">
                          <span>Логин</span>
                          <input
                            value={editForm.username}
                            onChange={editField("username")}
                            placeholder={account.email}
                            spellCheck={false}
                          />
                        </label>
                        <label className="settings-edit-field">
                          <span>IMAP-сервер</span>
                          <input
                            value={editForm.imapHost}
                            onChange={editField("imapHost")}
                            spellCheck={false}
                          />
                        </label>
                        <label className="settings-edit-field">
                          <span>IMAP-порт</span>
                          <input
                            value={editForm.imapPort}
                            onChange={editField("imapPort")}
                            inputMode="numeric"
                          />
                        </label>
                        <label className="settings-edit-field">
                          <span>SMTP-сервер</span>
                          <input
                            value={editForm.smtpHost}
                            onChange={editField("smtpHost")}
                            spellCheck={false}
                          />
                        </label>
                        <label className="settings-edit-field">
                          <span>SMTP-порт</span>
                          <input
                            value={editForm.smtpPort}
                            onChange={editField("smtpPort")}
                            inputMode="numeric"
                          />
                        </label>
                        <label className="settings-edit-field span-2">
                          <span>Новый пароль</span>
                          <input
                            type="password"
                            value={editForm.password}
                            onChange={editField("password")}
                            placeholder="оставить текущий"
                            autoComplete="new-password"
                          />
                        </label>
                      </div>
                      {editError && (
                        <div className="dialog-error settings-password-error">{editError}</div>
                      )}
                      <div className="settings-edit-note">
                        SSL/TLS для IMAP и SMTP. Пустой пароль — оставить текущий.
                      </div>
                      <div className="settings-edit-actions">
                        <button
                          className="btn"
                          onClick={() => {
                            setEditAccount(null);
                            setEditError(null);
                          }}
                        >
                          Отмена
                        </button>
                        <button
                          className="btn primary"
                          disabled={editBusy}
                          onClick={() => void saveEdit()}
                        >
                          {editBusy ? "Проверяем…" : "Сохранить"}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ))}

              {isTauri && (
                <div className="settings-account">
                  <div className="settings-account-text">
                    <div className="settings-account-name">Пароли из локального файла</div>
                    <div className="settings-account-email">
                      Перенести недостающие пароли из ~/.config/noctpost/secrets.json в Keychain
                    </div>
                  </div>
                  <button className="btn" onClick={() => void importDevSecrets()}>
                    Перенести
                  </button>
                </div>
              )}
            </div>
          )}

          {tab === "notifications" && (
            <div className="settings-section">
              <div className="settings-label">Уведомления</div>
              <div className="settings-account">
                <div className="settings-account-text">
                  <div className="settings-account-name">Новые письма</div>
                  <div className="settings-account-email">
                    Системное уведомление, когда окно не в фокусе
                  </div>
                </div>
                <button
                  className="btn"
                  style={{ marginRight: 10 }}
                  onClick={() => playNewMailSound(true)}
                >
                  Проверить звук
                </button>
                <button
                  className={`toggle${notificationsEnabled ? " on" : ""}`}
                  data-tip={
                    notificationsEnabled ? "Выключить уведомления" : "Включить уведомления"
                  }
                  onClick={() => setNotifications(!notificationsEnabled)}
                >
                  <span className="toggle-track">
                    <span className="toggle-knob" />
                  </span>
                </button>
              </div>
            </div>
          )}

          {tab === "keys" && (
            <div className="settings-section">
              <div className="settings-label">Горячие клавиши</div>
              <div className="shortcuts">
                {SHORTCUTS.map(([keys, label]) => (
                  <div className="shortcut" key={keys}>
                    <kbd>{keys}</kbd>
                    <span>{label}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === "about" && (
            <>
              <div className="settings-section">
                <div className="settings-label">Обновления</div>
                <div className="settings-account">
                  <div className="settings-account-text">
                    <div className="settings-account-name">Версия {APP_VERSION}</div>
                    <div className="settings-account-email">
                      {updateStatus === "checking"
                        ? "Проверяем…"
                        : updateStatus === "downloading"
                          ? updateProgress !== null
                            ? `Загрузка ${updateProgress}%`
                            : "Скачиваем…"
                          : updateStatus === "ready"
                            ? `Скачано ${updateVersion ?? "обновление"} — готово к установке`
                            : updateStatus === "installing"
                              ? "Устанавливаем…"
                              : updateStatus === "available"
                                ? `Доступна ${updateVersion}`
                                : updateStatus === "error"
                                  ? "Не удалось проверить обновления"
                                  : "Проверка при запуске и по кнопке"}
                    </div>
                  </div>
                  {updateStatus === "ready" ? (
                    <button className="btn primary" onClick={() => void installUpdate()}>
                      Установить
                    </button>
                  ) : updateStatus === "available" ? (
                    <button className="btn primary" onClick={() => void downloadUpdate()}>
                      <Icon name="refresh" size={12} />
                      Скачать
                    </button>
                  ) : (
                    <button
                      className="btn"
                      disabled={
                        updateStatus === "checking" ||
                        updateStatus === "downloading" ||
                        updateStatus === "installing"
                      }
                      onClick={() => void checkUpdate()}
                    >
                      <Icon name="refresh" size={12} />
                      Проверить
                    </button>
                  )}
                </div>
                {updateError && (
                  <div className="dialog-error" style={{ marginTop: 8 }}>
                    {updateError}
                  </div>
                )}
              </div>

              <div className="settings-section">
                <div className="settings-label">О сборке</div>
                <div className="settings-about">
                  noctpost {APP_VERSION} · Tauri 2 · Rust · React
                  <br />
                  Секреты: dev — локальный vault, release — системный Keychain.
                </div>
                <a
                  className="settings-github"
                  href="https://github.com/ImpProblem/noctpost"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Icon name="github" size={14} />
                  github.com/ImpProblem/noctpost
                </a>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
