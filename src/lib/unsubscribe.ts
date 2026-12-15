export interface UnsubscribeInfo {
  /** HTTPS URL that supports RFC 8058 one-click POST. */
  oneClick?: string;
  /** Any HTTP(S) landing page from List-Unsubscribe. */
  httpUrl?: string;
  /** mailto: address for an unsubscribe email. */
  mailto?: string;
  mailtoSubject?: string;
}

/**
 * Parses RFC 2369 `List-Unsubscribe` and RFC 8058 `List-Unsubscribe-Post`.
 * Clients may show a button whenever at least one usable option is present.
 */
export function parseUnsubscribe(
  list: string | null | undefined,
  post: string | null | undefined,
): UnsubscribeInfo | null {
  if (!list) return null;
  const entries = Array.from(list.matchAll(/<([^>]+)>/g)).map((match) => match[1].trim());
  const httpUrl = entries.find((url) => /^https?:\/\//i.test(url));
  const mailtoRaw = entries.find((url) => /^mailto:/i.test(url));
  let mailto: string | undefined;
  let mailtoSubject: string | undefined;
  if (mailtoRaw) {
    const [address, query] = mailtoRaw.slice("mailto:".length).split("?", 2);
    mailto = decodeURIComponent(address);
    if (query) {
      const subject = /(?:^|&)subject=([^&]*)/i.exec(query);
      if (subject) {
        mailtoSubject = decodeURIComponent(subject[1].replace(/\+/g, " "));
      }
    }
  }
  const supportsPost = Boolean(post && /List-Unsubscribe=One-Click/i.test(post));
  const oneClick = supportsPost && httpUrl && /^https:/i.test(httpUrl) ? httpUrl : undefined;
  if (!oneClick && !httpUrl && !mailto) return null;
  return { oneClick, httpUrl, mailto, mailtoSubject };
}
