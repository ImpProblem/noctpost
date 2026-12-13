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
  ["⌘ 1…7", "переключить папку"],
];

export function SettingsDialog() {
  const open = useMail((s) => s.settingsOpen);
  const close = useMail((s) => s.closeSettings);
  const accounts = useMail((s) => s.accounts);
  const removeAccount = useMail((s) => s.removeAccount);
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
            <div className="dialog-sub">Аккаунты, горячие клавиши, о сборке</div>
          </div>
          <button className="icon-btn" data-tip="Закрыть (Esc)" onClick={close}>
            <Icon name="x" size={14} />
          </button>
        </div>

        <div className="settings-body">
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
              <div className="settings-account" key={account.id}>
                <span className="side-account-dot" style={{ background: account.color }} />
                <div className="settings-account-text">
                  <div className="settings-account-name">{account.name}</div>
                  <div className="settings-account-email">{account.email}</div>
                </div>
                <span className="settings-account-provider">{account.provider}</span>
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
                data-tip={notificationsEnabled ? "Выключить уведомления" : "Включить уведомления"}
                onClick={() => setNotifications(!notificationsEnabled)}
              >
                <span className="toggle-track">
                  <span className="toggle-knob" />
                </span>
              </button>
            </div>
          </div>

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
          </div>
        </div>
      </div>
    </div>
  );
}
