import { useMail } from "../state/store";

/**
 * One switch, two places: the list header and the empty-today screen.
 * On = archived ("done") threads stay out of the inbox.
 */
export function DoneToggle({ className = "" }: { className?: string }) {
  const hideArchived = useMail((s) => s.hideArchived);
  const setHideArchived = useMail((s) => s.setHideArchived);

  return (
    <button
      className={`toggle${hideArchived ? " on" : ""}${className ? ` ${className}` : ""}`}
      onClick={() => void setHideArchived(!hideArchived)}
      data-tip={
        hideArchived
          ? "Показать письма, отмеченные выполненными (в архиве)"
          : "Скрывать письма, отмеченные выполненными"
      }
    >
      <span className="toggle-track">
        <span className="toggle-knob" />
      </span>
      <span className="toggle-text">Выполненные</span>
    </button>
  );
}
