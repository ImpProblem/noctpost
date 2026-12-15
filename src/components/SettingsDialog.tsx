import { useState } from "react";
import { APP_VERSION } from "../lib/app-info";
import { isTauri } from "../lib/api";
import { playNewMailSound } from "../lib/notify-sound";
import { loadSignature, saveSignature } from "../lib/signature";
import { useMail } from "../state/store";
import type { SwipeAction } from "../state/store";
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
  ["⌘ ,", "настройки"],
  ["⌘ T", "новая вкладка"],
  ["⌘ W", "закрыть вкладку"],
  ["⌘ 1…7", "переключить папку"],
];

type SettingsTab = "accounts" | "notifications" | "behavior" | "keys" | "about";

const TABS: Array<{ id: SettingsTab; label: string }> = [
  { id: "accounts", label: "Аккаунты" },
  { id: "notifications", label: "Уведомления" },
  { id: "behavior", label: "Поведение" },
  { id: "keys", label: "Клавиши" },
  { id: "about", label: "О программе" },
];

const SWIPE_LABELS: Record<SwipeAction, string> = {
  none: "Ничего",
  archive: "В архив",
  trash: "В корзину",
  read: "Прочитано",
  star: "В избранное",
  snooze: "Отложить",
};

const IS_MAC = typeof navigator !== "undefined" && /Mac/i.test(navigator.userAgent);

export function SettingsDialog() {
  const open = useMail((s) => s.settingsOpen);
  const close = useMail((s) => s.closeSettings);
  const accounts = useMail((s) => s.accounts);
  const removeAccount = useMail((s) => s.removeAccount);
  const setAddOpen = useMail((s) => s.setAddOpen);
  const updateAccount = useMail((s) => s.updateAccount);
  const reconnectGmail = useMail((s) => s.reconnectGmail);
  const importDevSecrets = useMail((s) => s.importDevSecrets);
  const sync = useMail((s) => s.sync);
  const syncing = useMail((s) => s.syncing);
  const notificationsEnabled = useMail((s) => s.notificationsEnabled);
  const setNotifications = useMail((s) => s.setNotifications);
  const soundEnabled = useMail((s) => s.soundEnabled);
  const setSound = useMail((s) => s.setSound);
  const autoCopyCodes = useMail((s) => s.autoCopyCodes);
  const setAutoCopyCodes = useMail((s) => s.setAutoCopyCodes);
  const backgroundEnabled = useMail((s) => s.backgroundEnabled);
  const setBackground = useMail((s) => s.setBackground);
  const syncMinutes = useMail((s) => s.syncMinutes);
  const setSyncMinutes = useMail((s) => s.setSyncMinutes);
  const updateVersion = useMail((s) => s.updateVersion);
  const updateStatus = useMail((s) => s.updateStatus);
  const updateProgress = useMail((s) => s.updateProgress);
  const updateError = useMail((s) => s.updateError);
  const checkUpdate = useMail((s) => s.checkUpdate);
  const downloadUpdate = useMail((s) => s.downloadUpdate);
  const installUpdate = useMail((s) => s.installUpdate);
  const rowActions = useMail((s) => s.rowActions);
  const setRowActions = useMail((s) => s.setRowActions);
  const swipeLeft = useMail((s) => s.swipeLeft);
  const swipeRight = useMail((s) => s.swipeRight);
  const setSwipeAction = useMail((s) => s.setSwipeAction);
  const undoSeconds = useMail((s) => s.undoSeconds);
  const setUndoSeconds = useMail((s) => s.setUndoSeconds);

  const [tab, setTab] = useState<SettingsTab>("accounts");
  const confirming = useMail((s) => s.accountDelete);
  const requestAccountDelete = useMail((s) => s.requestAccountDelete);
  const cancelAccountDelete = useMail((s) => s.cancelAccountDelete);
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
    signature: "",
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
    saveSignature(editAccount, editForm.signature);
    setEditAccount(null);
  };

  const editField =
    (key: keyof typeof editForm) => (event: React.ChangeEvent<HTMLInputElement>) =>
      setEditForm((prev) => ({ ...prev, [key]: event.target.value }));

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
            <div className="dialog-sub">Аккаунты, уведомления, поведение, клавиши и сборка</div>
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
                <div className="settings-label-actions">
                  <button className="btn" onClick={() => setAddOpen(true)}>
                    <Icon name="plus" size={12} />
                    Добавить
                  </button>
                  <button className="btn" disabled={syncing} onClick={() => void sync()}>
                    <span className={syncing ? "spin" : ""}>
                      <Icon name="refresh" size={12} />
                    </span>
                    {syncing ? "Синхронизируем…" : "Синхронизировать все"}
                  </button>
                </div>
              </div>

              {syncing && (
                <div className="sync-progress" role="progressbar" aria-label="Синхронизация">
                  <span />
                </div>
              )}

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
                            signature: loadSignature(account.id),
                          });
                          setEditError(null);
                        }}
                      >
                        <Icon name="pencil" size={14} />
                      </button>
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
                      onClick={() => requestAccountDelete(account.id)}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>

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
                      <div className="field">
                        <label htmlFor="acc-signature">Подпись</label>
                        <textarea
                          id="acc-signature"
                          rows={3}
                          value={editForm.signature}
                          placeholder="Добавляется в новые письма и ответы"
                          onChange={(event) =>
                            setEditForm((prev) => ({
                              ...prev,
                              signature: event.target.value,
                            }))
                          }
                        />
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

              <div className="settings-account">
                <div className="settings-account-text">
                  <div className="settings-account-name">Звук</div>
                  <div className="settings-account-email">
                    Совиный крик при новом письме, когда окно не в фокусе
                  </div>
                </div>
                <button
                  className={`toggle${soundEnabled ? " on" : ""}`}
                  data-tip={soundEnabled ? "Выключить звук" : "Включить звук"}
                  onClick={() => setSound(!soundEnabled)}
                >
                  <span className="toggle-track">
                    <span className="toggle-knob" />
                  </span>
                </button>
              </div>

              <div className="settings-account">
                <div className="settings-account-text">
                  <div className="settings-account-name">Копировать коды подтверждения</div>
                  <div className="settings-account-email">
                    Код из свежего письма сразу попадает в буфер обмена
                  </div>
                </div>
                <button
                  className={`toggle${autoCopyCodes ? " on" : ""}`}
                  data-tip={
                    autoCopyCodes
                      ? "Выключить автокопирование кодов"
                      : "Включить автокопирование кодов"
                  }
                  onClick={() => setAutoCopyCodes(!autoCopyCodes)}
                >
                  <span className="toggle-track">
                    <span className="toggle-knob" />
                  </span>
                </button>
              </div>
            </div>
          )}

          {tab === "behavior" && (
            <div className="settings-section">
              {IS_MAC && (
                <>
                  <div className="settings-label">Приложение</div>
                  <div className="settings-account">
                    <div className="settings-account-text">
                      <div className="settings-account-name">Оставаться в фоне</div>
                      <div className="settings-account-email">
                        Закрытие окна прячет его: синхронизация и уведомления работают
                        дальше. Выйти совсем — ⌘Q.
                      </div>
                    </div>
                    <button
                      className={`toggle${backgroundEnabled ? " on" : ""}`}
                      data-tip={
                        backgroundEnabled
                          ? "Закрывать в фон"
                          : "Выходить при закрытии окна"
                      }
                      onClick={() => setBackground(!backgroundEnabled)}
                    >
                      <span className="toggle-track">
                        <span className="toggle-knob" />
                      </span>
                    </button>
                  </div>
                </>
              )}

              <div className="settings-label" style={IS_MAC ? { marginTop: 18 } : undefined}>
                Почта
              </div>
              <div className="settings-account">
                <div className="settings-account-text">
                  <div className="settings-account-name">Проверять почту</div>
                  <div className="settings-account-email">
                    IMAP приходит мгновенно через IDLE; Gmail проверяется каждые 15 секунд.
                    Интервал — резервная проверка
                  </div>
                </div>
                <select
                  className="settings-select"
                  value={syncMinutes}
                  onChange={(event) => setSyncMinutes(Number(event.target.value))}
                >
                  <option value={1}>Каждую минуту</option>
                  <option value={5}>Каждые 5 минут</option>
                  <option value={15}>Каждые 15 минут</option>
                  <option value={30}>Каждые 30 минут</option>
                  <option value={0}>Только вручную</option>
                </select>
              </div>

              <div className="settings-label" style={{ marginTop: 18 }}>
                Список писем
              </div>
              <div className="settings-account">
                <div className="settings-account-text">
                  <div className="settings-account-name">Кнопки при наведении</div>
                  <div className="settings-account-email">
                    Звезда, прочитано, отложить и архив справа в строке письма
                  </div>
                </div>
                <button
                  className={`toggle${rowActions ? " on" : ""}`}
                  data-tip={rowActions ? "Скрыть кнопки" : "Показывать кнопки"}
                  onClick={() => setRowActions(!rowActions)}
                >
                  <span className="toggle-track">
                    <span className="toggle-knob" />
                  </span>
                </button>
              </div>

              <div className="settings-account">
                <div className="settings-account-text">
                  <div className="settings-account-name">Смахнуть влево</div>
                  <div className="settings-account-email">Жест справа налево по строке письма</div>
                </div>
                <select
                  className="settings-select"
                  value={swipeLeft}
                  onChange={(event) =>
                    setSwipeAction("left", event.target.value as SwipeAction)
                  }
                >
                  {(Object.keys(SWIPE_LABELS) as SwipeAction[]).map((action) => (
                    <option key={action} value={action}>
                      {SWIPE_LABELS[action]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="settings-account">
                <div className="settings-account-text">
                  <div className="settings-account-name">Смахнуть вправо</div>
                  <div className="settings-account-email">Жест слева направо по строке письма</div>
                </div>
                <select
                  className="settings-select"
                  value={swipeRight}
                  onChange={(event) =>
                    setSwipeAction("right", event.target.value as SwipeAction)
                  }
                >
                  {(Object.keys(SWIPE_LABELS) as SwipeAction[]).map((action) => (
                    <option key={action} value={action}>
                      {SWIPE_LABELS[action]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="settings-label" style={{ marginTop: 18 }}>
                Отмена действий
              </div>
              <div className="settings-account">
                <div className="settings-account-text">
                  <div className="settings-account-name">Сколько ждать отмены</div>
                  <div className="settings-account-email">
                    Кнопка «Отменить» в тосте и ⌘Z. 0 — без отмены.
                  </div>
                </div>
                <div className="undo-delay">
                  {[0, 5, 10].map((seconds) => (
                    <button
                      key={seconds}
                      className={`chip${undoSeconds === seconds ? " active" : ""}`}
                      onClick={() => setUndoSeconds(seconds)}
                    >
                      {seconds === 0 ? "Выкл" : `${seconds} с`}
                    </button>
                  ))}
                  <input
                    type="number"
                    min={0}
                    max={60}
                    value={undoSeconds}
                    aria-label="Своё время отмены, секунд"
                    onChange={(event) => setUndoSeconds(Number(event.target.value))}
                  />
                  <span className="undo-delay-unit">с</span>
                </div>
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

      {confirming &&
        (() => {
          const account = accounts.find((item) => item.id === confirming);
          if (!account) return null;
          return (
            <div
              className="dialog-overlay confirm-overlay"
              onMouseDown={(event) => {
                event.stopPropagation();
                cancelAccountDelete();
              }}
            >
              <div
                className="dialog confirm-delete"
                onMouseDown={(event) => event.stopPropagation()}
              >
                <div className="dialog-head">
                  <div className="dialog-icon danger">
                    <Icon name="trash" size={18} />
                  </div>
                  <div>
                    <div className="dialog-title">Удалить аккаунт?</div>
                    <div className="dialog-sub">
                      {account.name} · {account.email}
                    </div>
                  </div>
                </div>
                <div className="dialog-body">
                  <p className="confirm-text">
                    Локальная копия писем этого аккаунта исчезнет. На сервере письма
                    останутся.
                  </p>
                </div>
                <div className="dialog-actions">
                  <button className="btn" onClick={() => cancelAccountDelete()}>
                    Отмена
                  </button>
                  <button
                    className="btn danger"
                    onClick={() => {
                      const id = account.id;
                      cancelAccountDelete();
                      void removeAccount(id);
                    }}
                  >
                    Удалить
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
    </div>
  );
}
