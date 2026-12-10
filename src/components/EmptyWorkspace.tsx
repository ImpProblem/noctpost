import { useMail } from "../state/store";
import { DoneToggle } from "./DoneToggle";
import { EmptyArt } from "./EmptyArt";
import { Icon } from "./Icon";

/**
 * The whole content area when the inbox is empty: the list and the reading
 * pane are merged into one surface, so there is no empty column on the right.
 */
export function EmptyWorkspace() {
  const sync = useMail((s) => s.sync);
  const syncing = useMail((s) => s.syncing);
  const setAddOpen = useMail((s) => s.setAddOpen);

  return (
    <section className="empty-workspace">
      <div className="empty-center">
        <EmptyArt file="empty-inbox.png" className="empty-art-lg" />
        <div className="empty-title-lg">Всё разобрано</div>
        <div className="empty-sub-lg">Ты молодец. Входящие чистые.</div>
        <div className="empty-actions">
          <button className="btn" onClick={() => void sync()} disabled={syncing}>
            <span className={syncing ? "spin" : ""}>
              <Icon name="refresh" size={13} />
            </span>
            {syncing ? "Синхронизируем…" : "Проверить почту"}
          </button>
          <button className="btn" onClick={() => setAddOpen(true)}>
            <Icon name="plus" size={13} />
            Добавить аккаунт
          </button>
        </div>

        <div className="empty-filter">
          <DoneToggle />
        </div>
      </div>

      <EmptyArt file="empty-owl.png" className="workspace-owl" />
    </section>
  );
}
