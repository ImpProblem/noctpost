import { useEffect, useRef } from "react";
import { useMail } from "../state/store";
import { Icon, type IconName } from "./Icon";

export function ContextMenu() {
  const menu = useMail((s) => s.contextMenu);
  const close = useMail((s) => s.closeContextMenu);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    const onDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) close();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("blur", close);
    };
  }, [menu, close]);

  if (!menu) return null;

  const width = 236;
  const height = Math.min(menu.items.length * 30 + 12, 380);
  const x = Math.min(menu.x, window.innerWidth - width - 8);
  const y = Math.min(menu.y, window.innerHeight - height - 8);

  return (
    <div
      className="context-menu"
      ref={ref}
      style={{ left: Math.max(8, x), top: Math.max(8, y), width }}
      onContextMenu={(event) => event.preventDefault()}
    >
      {menu.items.map((item, index) =>
        item.separator ? (
          <div className="context-sep" key={`sep-${index}`} />
        ) : (
          <button
            key={`${item.label}-${index}`}
            className={`context-item${item.danger ? " danger" : ""}`}
            disabled={item.disabled}
            onClick={() => {
              close();
              item.run?.();
            }}
          >
            {item.icon ? <Icon name={item.icon as IconName} size={14} /> : <span className="context-icon-gap" />}
            <span className="context-label">{item.label}</span>
            {item.hint && <kbd>{item.hint}</kbd>}
          </button>
        ),
      )}
    </div>
  );
}
