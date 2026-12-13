import { useMail } from "../state/store";
import { contactColor, contactInitial } from "./Sidebar";
import { Icon } from "./Icon";

function lastSeenLabel(timestamp: number): string {
  if (!timestamp) return "ещё не было переписки";
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "ещё не было переписки";
  return `последний контакт ${new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date)}`;
}

/**
 * The right-hand surface for the "Контакты" tab. The list lives in the
 * sidebar, so this pane is one address book card rather than another list.
 */
export function ContactsView() {
  const contacts = useMail((s) => s.contacts);
  const contactEmail = useMail((s) => s.contactEmail);
  const contactsLoading = useMail((s) => s.contactsLoading);
  const loadContacts = useMail((s) => s.loadContacts);
  const openComposer = useMail((s) => s.openComposer);
  const updateComposer = useMail((s) => s.updateComposer);
  const pushToast = useMail((s) => s.pushToast);

  const person = contacts.find((c) => c.email === contactEmail) ?? null;

  const write = () => {
    if (!person) return;
    openComposer("new");
    updateComposer({ to: person.email });
  };

  const copy = async () => {
    if (!person) return;
    try {
      await navigator.clipboard.writeText(person.email);
      pushToast("Адрес скопирован");
    } catch {
      pushToast(person.email);
    }
  };

  return (
    <section className="contacts-pane">
      <header className="contacts-header" data-tauri-drag-region>
        <span className="contacts-header-title" data-tauri-drag-region>
          Контакты
        </span>
        <span className="contacts-header-count" data-tauri-drag-region>
          {contacts.length > 0 ? contacts.length : ""}
        </span>
        <div className="spacer" data-tauri-drag-region />
        <button
          className="icon-btn"
          data-tip="Обновить список"
          onClick={() => void loadContacts()}
          disabled={contactsLoading}
        >
          <span className={contactsLoading ? "spin" : ""}>
            <Icon name="refresh" size={14} />
          </span>
        </button>
      </header>

      <div className="contacts-body">
        {person ? (
          <article className="contact-card-lg">
            <div
              className="contact-avatar-lg"
              style={{ background: contactColor(person.email) }}
            >
              {contactInitial(person)}
            </div>
            <h2 className="contact-name-lg">{person.name || person.email}</h2>
            {person.name && <div className="contact-email-lg">{person.email}</div>}
            <div className="contact-meta">{lastSeenLabel(person.lastSeen)}</div>

            <div className="contact-stats">
              <div className="contact-stat">
                <span className="contact-stat-value">{person.sent}</span>
                <span className="contact-stat-label">отправлено</span>
              </div>
              <div className="contact-stat">
                <span className="contact-stat-value">{person.received}</span>
                <span className="contact-stat-label">получено</span>
              </div>
            </div>

            <div className="contact-actions">
              <button className="btn primary" onClick={write}>
                <Icon name="send" size={13} />
                Написать
              </button>
              <button className="btn" onClick={() => void copy()}>
                <Icon name="file" size={13} />
                Скопировать адрес
              </button>
            </div>
          </article>
        ) : (
          <div className="contacts-empty">
            <Icon name="users" size={34} />
            <div className="contacts-empty-title">
              {contacts.length === 0 ? "Контактов пока нет" : "Выберите контакт"}
            </div>
            <div className="contacts-empty-hint">
              {contacts.length === 0
                ? "Адресная книга соберётся сама из вашей переписки."
                : "Список контактов — в левой панели."}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
