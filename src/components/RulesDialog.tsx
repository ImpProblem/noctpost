import { useState } from "react";
import { useMail } from "../state/store";
import { Icon } from "./Icon";

const FIELD_LABELS: Record<string, string> = {
  from: "От",
  subject: "Тема",
  to: "Кому",
};

const ACTION_LABELS: Record<string, string> = {
  archive: "В архив",
  trash: "В корзину",
  read: "Прочитать",
  star: "В избранное",
};

export function RulesDialog() {
  const open = useMail((s) => s.rulesOpen);
  const close = useMail((s) => s.closeRules);
  const rules = useMail((s) => s.rules);
  const accounts = useMail((s) => s.accounts);
  const addRule = useMail((s) => s.addRule);
  const toggleRule = useMail((s) => s.toggleRule);
  const removeRule = useMail((s) => s.removeRule);

  const [accountId, setAccountId] = useState("");
  const [field, setField] = useState("from");
  const [value, setValue] = useState("");
  const [action, setAction] = useState("archive");

  if (!open) return null;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!value.trim()) return;
    await addRule({
      accountId: accountId || null,
      name: `${FIELD_LABELS[field]}: ${value.trim()}`,
      field,
      value: value.trim(),
      action,
    });
    setValue("");
  };

  return (
    <div className="dialog-overlay" onMouseDown={close}>
      <div className="dialog rules" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dialog-head">
          <div className="dialog-icon">
            <Icon name="filter" size={17} />
          </div>
          <div style={{ flex: 1 }}>
            <div className="dialog-title">Правила</div>
            <div className="dialog-sub">
              Новые письма сортируются сами: по отправителю, теме или получателю.
            </div>
          </div>
          <button className="icon-btn" data-tip="Закрыть (Esc)" onClick={close}>
            <Icon name="x" size={14} />
          </button>
        </div>

        <div className="rules-list">
          {rules.length === 0 ? (
            <div className="rules-empty">
              Пока нет правил. Первое — в форме ниже.
            </div>
          ) : (
            rules.map((rule) => (
              <div className="rule-row" key={rule.id}>
                <div className="rule-info">
                  <div className="rule-name">{rule.name}</div>
                  <div className="rule-desc">
                    {FIELD_LABELS[rule.field] ?? rule.field} содержит «{rule.value}» →{" "}
                    {ACTION_LABELS[rule.action] ?? rule.action}
                    {rule.accountId
                      ? ` · ${accounts.find((a) => a.id === rule.accountId)?.name ?? ""}`
                      : " · все аккаунты"}
                  </div>
                </div>
                <button
                  className={`toggle${rule.enabled ? " on" : ""}`}
                  data-tip={rule.enabled ? "Выключить правило" : "Включить правило"}
                  onClick={() => void toggleRule(rule.id, !rule.enabled)}
                >
                  <span className="toggle-track">
                    <span className="toggle-knob" />
                  </span>
                </button>
                <button
                  className="icon-btn"
                  data-tip="Удалить правило"
                  onClick={() => void removeRule(rule.id)}
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>
            ))
          )}
        </div>

        <form className="rule-form" onSubmit={submit}>
          <div className="rule-form-row">
            <select
              className="rule-input"
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              data-tip="Аккаунт"
            >
              <option value="">Все аккаунты</option>
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                </option>
              ))}
            </select>

            <select
              className="rule-input"
              value={field}
              onChange={(e) => setField(e.target.value)}
              data-tip="Поле"
            >
              <option value="from">От</option>
              <option value="subject">Тема</option>
              <option value="to">Кому</option>
            </select>

            <input
              className="rule-input grow"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="содержит…"
            />

            <select
              className="rule-input"
              value={action}
              onChange={(e) => setAction(e.target.value)}
              data-tip="Действие"
            >
              <option value="archive">В архив</option>
              <option value="read">Прочитать</option>
              <option value="star">В избранное</option>
              <option value="trash">В корзину</option>
            </select>

            <button className="btn primary" type="submit" disabled={!value.trim()}>
              Добавить
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
