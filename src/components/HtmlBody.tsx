import { memo, useEffect, useMemo, useRef, useState } from "react";
import { openExternal } from "../lib/open";

const STYLES = `
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #0b0d11; color-scheme: dark; max-width: 100%; overflow-x: hidden; }
  body {
    color: #d3d8e0;
    font: 14px/1.62 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", sans-serif;
    overflow-wrap: break-word;
  }
  div { max-width: 100%; }
  a { color: #c4b5fd; text-decoration: none; border-bottom: 1px solid rgba(167,139,250,.35); }
  img, video { max-width: 100%; height: auto; }
  table { max-width: 100%; border-collapse: collapse; }
  td, th { overflow-wrap: break-word; }
  blockquote {
    margin: 8px 0; padding-left: 10px;
    border-left: 2px solid #2a2f37; color: #a2aab7;
  }
  pre, code { font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: 12.5px; }
  pre { max-width: 100%; white-space: pre-wrap; overflow-wrap: anywhere; }
  h1, h2, h3 { font-size: 16px; line-height: 1.3; margin: 12px 0 6px; }
`;

function buildDocument(html: string, allowImages: boolean, nonce: string): string {
  // No scripts, ever. Remote images only when the user opts in.
  const images = allowImages ? "http: https: data: cid:" : "data: cid:";
  const csp = `default-src 'none'; img-src ${images}; style-src 'unsafe-inline'; font-src data:; media-src 'none'; script-src 'nonce-${nonce}';`;
  // Emails often ship a full `<html><head><body>` document. Embedding that
  // inside another body makes WebKit parse a document within a document, and
  // a body measured before that settles comes out nearly empty. Normalising
  // it here keeps the styles and lifts the real body content into our page.
  let head = "";
  let body = html;
  let bodyStyle = "";
  try {
    const parsed = new DOMParser().parseFromString(html, "text/html");
    head = Array.from(parsed.head.querySelectorAll("style"))
      .map((node) => node.outerHTML)
      .join("");
    // The email's <body> often carries its own colours; dropping the element
    // must not drop those, or a light letter inherits our dark text colour.
    bodyStyle = parsed.body.getAttribute("style") ?? "";
    body = parsed.body.innerHTML;
  } catch {
    // Fall back to the raw markup; the iframe is sandboxed either way.
  }
  const bodyAttr = bodyStyle ? ` style="${bodyStyle.replace(/"/g, "&quot;")}"` : "";
  // Link clicks must be caught inside the frame: WKWebView does not reliably
  // deliver sandboxed frame clicks to listeners installed by the parent.
  const bridge = `<script nonce="${nonce}">
    document.addEventListener("click", function (event) {
      var target = event.target;
      var anchor = target && target.closest ? target.closest("a[href]") : null;
      if (!anchor) return;
      var href = anchor.getAttribute("href") || "";
      if (!href || href.charAt(0) === "#") return;
      var url = anchor.href;
      if (!/^(https?:|mailto:|tel:)/i.test(url)) return;
      event.preventDefault();
      event.stopPropagation();
      window.parent.postMessage({ __noctLink: url }, "*");
    }, true);
  </script>`;
  return `<!doctype html><html><head><base target="_blank">
    <meta http-equiv="Content-Security-Policy" content="${csp}">
    <style>${STYLES}</style>${head}</head><body${bodyAttr}>${body}${bridge}</body></html>`;
}

/**
 * Email HTML in a sandbox without scripts. Remote images are blocked by CSP
 * until `allowImages` flips, which is the tracking-pixel defence.
 */
export const HtmlBody = memo(function HtmlBody({
  html,
  allowImages,
}: {
  html: string;
  allowImages: boolean;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(120);
  const [revision, setRevision] = useState(0);
  const nonceRef = useRef("");
  if (!nonceRef.current) {
    nonceRef.current =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : Math.random().toString(36).slice(2);
  }
  // Parsing a long marketing email is not free; keep the document while the
  // message and the image switch are unchanged.
  const doc = useMemo(
    () => buildDocument(html, allowImages, nonceRef.current),
    [html, allowImages],
  );

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const document = frame.contentDocument;
    if (!document) return;

    let observer: ResizeObserver | undefined;
    const update = () => {
      const body = document.body;
      if (!body) return;
      // Measure the body, not the document element: the latter never reports
      // less than the iframe viewport, so the frame could only ever grow.
      const measured = body.scrollHeight || document.documentElement?.scrollHeight || 0;
      if (measured > 0) setHeight(Math.min(6000, Math.max(60, measured)));
    };

    // Fonts and images change the layout after the first paint; without these
    // retries a heavy marketing email could stay clipped at its header.
    const timers = [0, 120, 400, 900, 1800].map((delay) =>
      window.setTimeout(update, delay),
    );
    const images = Array.from(document.images);
    images.forEach((image) => {
      image.addEventListener("load", update);
      image.addEventListener("error", update);
    });
    void document.fonts?.ready.then(update).catch(() => {});

    // The injected script posts the clicked link out of the frame; opening it
    // here keeps the sandbox in charge of the email HTML itself.
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow) return;
      const payload = event.data as { __noctLink?: unknown } | null;
      const url = typeof payload?.__noctLink === "string" ? payload.__noctLink : "";
      if (/^(https?:|mailto:|tel:)/i.test(url)) void openExternal(url);
    };
    window.addEventListener("message", onMessage);

    // Fallback for a frame whose injected script was blocked by a stricter
    // CSP: the parent can still see same-origin clicks.
    const onClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = anchor.getAttribute("href") ?? "";
      if (!href || href.startsWith("#")) return;
      const url = anchor.href;
      if (!/^(https?:|mailto:|tel:)/i.test(url)) return;
      event.preventDefault();
      event.stopPropagation();
      void openExternal(url);
    };
    document.addEventListener("click", onClick, true);

    update();
    observer = new ResizeObserver(update);
    if (document.body) observer.observe(document.body);
    if (document.documentElement) observer.observe(document.documentElement);
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      images.forEach((image) => {
        image.removeEventListener("load", update);
        image.removeEventListener("error", update);
      });
      window.removeEventListener("message", onMessage);
      document.removeEventListener("click", onClick, true);
      observer?.disconnect();
    };
  }, [doc, revision]);

  return (
    <iframe
      ref={frameRef}
      className="html-frame"
      sandbox="allow-scripts allow-same-origin"
      srcDoc={doc}
      style={{ height }}
      onLoad={() => setRevision((value) => value + 1)}
      title="Письмо в HTML"
    />
  );
});
