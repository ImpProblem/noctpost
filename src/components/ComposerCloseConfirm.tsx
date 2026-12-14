import { useMail } from "../state/store";
import { Icon } from "./Icon";

/** Guard against losing a draft when Escape or the close button is pressed. */
export function ComposerCloseConfirm() {
  const open = useMail((s) => s.composerCloseConfirm);
  const cancel = useMail((s) => s.cancelCloseComposer);
  const confirm = useMail((s) => s.confirmCloseComposer);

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
            <div className="dialog-sub">В черновике есть текст, он будет удалён.</div>
          </div>
        </div>
        <div className="dialog-actions">
          <button className="btn" onClick={cancel}>
            Продолжить редактирование
          </button>
          <button className="btn danger" onClick={confirm}>
            Закрыть без сохранения
          </button>
        </div>
      </div>
    </div>
  );
}
