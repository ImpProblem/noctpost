import { useMail } from "../state/store";
import { Icon } from "./Icon";

/** Guard against losing a draft when Escape or the close button is pressed. */
export function ComposerCloseConfirm() {
  const open = useMail((s) => s.composerCloseConfirm);
  const cancel = useMail((s) => s.cancelCloseComposer);
  const save = useMail((s) => s.saveAndCloseComposer);
  const discard = useMail((s) => s.confirmCloseComposer);

  if (!open) return null;

  return (
    <div className="dialog-overlay composer-confirm-overlay" onMouseDown={cancel}>
      <div className="dialog composer-confirm" onMouseDown={(event) => event.stopPropagation()}>
        <div className="dialog-head">
          <div className="dialog-icon">
            <Icon name="alert" size={17} />
          </div>
          <div style={{ flex: 1 }}>
            <div className="dialog-title">Закрыть письмо?</div>
            <div className="dialog-sub">
              Черновик можно сохранить — он останется в «Черновиках» и в приложении.
            </div>
          </div>
        </div>
        <div className="dialog-actions">
          <button className="btn primary" onClick={save}>
            Сохранить черновик
          </button>
          <button className="btn" onClick={cancel}>
            Продолжить редактирование
          </button>
          <button className="btn danger" onClick={discard}>
            Удалить черновик
          </button>
        </div>
      </div>
    </div>
  );
}
