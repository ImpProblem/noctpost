import { memo, useEffect, useMemo, useRef, useState } from "react";
import { openExternal } from "../lib/open";

function emailStyles(light: boolean): string {
  const bg = light ? "#ffffff" : "#0b0d11";
  const scheme = light ? "light" : "dark";
  const text = light ? "#1a1d21" : "#d3d8e0";
  const link = light ? "#1f5fd0" : "#c4b5fd";
  const linkLine = light ? "rgba(31,95,208,.3)" : "rgba(167,139,250,.35)";
  const quoteBorder = light ? "#d3d8e0" : "#2a2f37";
  const quoteText = light ? "#4b5563" : "#a2aab7";
  return `
  * { box-sizing: border-box; }
  /* Email HTML assumes the browser default: black text on white. Newsletters
     with a light container get that default; plain replies and dark letters
     without any background keep the app's dark reading theme. The email's own
     body/style colours still win because they come later or inline. */
  html, body { margin: 0; padding: 0; background: ${bg}; color-scheme: ${scheme}; max-width: 100%; overflow: hidden; }
  body {
    color: ${text};
    font: 14px/1.62 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", sans-serif;
    overflow-wrap: break-word;
  }
  div { max-width: 100%; }
  a { color: ${link}; text-decoration: none; border-bottom: 1px solid ${linkLine}; }
  img, video { max-width: 100%; height: auto; }
  table { max-width: 100%; border-collapse: collapse; }
  td, th { overflow-wrap: break-word; }
  blockquote {
    margin: 8px 0; padding-left: 10px;
    border-left: 2px solid ${quoteBorder}; color: ${quoteText};
  }
  pre, code { font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: 12.5px; }
  pre { max-width: 100%; white-space: pre-wrap; overflow-wrap: anywhere; }
  h1, h2, h3 { font-size: 16px; line-height: 1.3; margin: 12px 0 6px; }
  .noct-img-fallback {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 24px;
    min-height: 20px;
    max-width: 100%;
    padding: 3px 8px;
    border: 1px solid rgba(128, 138, 150, 0.4);
    border-radius: 8px;
    background: rgba(128, 138, 150, 0.14);
    color: inherit;
    font: 11px/1.25 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", sans-serif;
    text-align: center;
    text-decoration: none;
    vertical-align: middle;
    overflow-wrap: anywhere;
  }
`;
}

/** Does the email markup itself ask for a light page/container background? */
function hasLightBackground(html: string): boolean {
  return /(?:bgcolor\s*=\s*["']?\s*(?:#fff(?:fff)?|white)\b|background(?:-color)?\s*:\s*(?:#fff(?:fff)?\b|white\b|#[fF][0-9a-fA-F]{2,5}\b|rgb\(\s*2[3-5]\d\s*,\s*2[3-5]\d\s*,\s*2[3-5]\d\s*\)))/i.test(
    html,
  );
}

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
  let htmlStyle = "";
  try {
    const parsed = new DOMParser().parseFromString(html, "text/html");
    head = Array.from(parsed.head.querySelectorAll("style"))
      .map((node) => node.outerHTML)
      .join("");
    // Keep the document-level background/font rules many newsletters put on
    // <html> or <body>; dropping the elements must not drop their colours.
    htmlStyle = parsed.documentElement?.getAttribute("style") ?? "";
    bodyStyle = parsed.body.getAttribute("style") ?? "";
    // While remote images are blocked, replace them with readable alt-text
    // chips instead of leaving WebKit's empty, invisible boxes (newsletter
    // footers often put all social links into icon-only <img> tags).
    if (!allowImages) {
      for (const img of Array.from(parsed.body.querySelectorAll("img"))) {
        const src = (img.getAttribute("src") || img.getAttribute("data-src") || "").trim();
        if (!/^(https?:)?\/\//i.test(src)) continue;
        const width = Number(img.getAttribute("width") || img.getAttribute("height") || 0);
        const height = Number(img.getAttribute("height") || 0);
        if ((width > 0 && width <= 2) || (height > 0 && height <= 2)) {
          img.remove();
          continue;
        }
        const alt = (img.getAttribute("alt") || "").trim();
        const span = parsed.createElement("span");
        span.className = "noct-img-fallback";
        span.textContent = alt || "Картинка";
        span.setAttribute("title", alt ? `Картинка: ${alt}` : "Картинка");
        img.replaceWith(span);
      }
    }
    body = parsed.body.innerHTML;
  } catch {
    // Fall back to the raw markup; the iframe is sandboxed either way.
  }
  const quoteStyle = (value: string) => value.replace(/"/g, "&quot;");
  const htmlAttr = htmlStyle ? ` style="${quoteStyle(htmlStyle)}"` : "";
  const bodyAttr = bodyStyle ? ` style="${quoteStyle(bodyStyle)}"` : "";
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

    // Keyboard shortcuts must keep working while focus is inside the email
    // frame (otherwise pressing E after scrolling/selecting mail text needs a
    // second click on the list first).
    document.addEventListener("keydown", function (event) {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      var target = event.target;
      if (target && target.closest) {
        if (target.closest("input, textarea, select, [contenteditable='true']")) return;
      }
      var code = event.code || "";
      if (!/^(KeyE|KeyJ|KeyK|KeyS|KeyU|KeyL|KeyC|KeyR|KeyA|KeyF|Slash|Escape)$/.test(code)) return;
      event.preventDefault();
      event.stopPropagation();
      window.parent.postMessage({
        __noctKey: { code: code, key: event.key || code, shiftKey: !!event.shiftKey }
      }, "*");
    }, true);

    function fallbackImage(img) {
      if (!img || img.tagName !== "IMG") return;
      var w = parseInt(img.getAttribute("width") || "0", 10);
      var h = parseInt(img.getAttribute("height") || "0", 10);
      if ((w > 0 && w <= 2) || (h > 0 && h <= 2)) {
        img.style.display = "none";
        return;
      }
      var alt = (img.getAttribute("alt") || "").trim();
      var span = document.createElement("span");
      span.className = "noct-img-fallback";
      span.textContent = alt || "Картинка";
      span.title = alt ? "Картинка: " + alt : "Картинка";
      img.replaceWith(span);
    }
    document.addEventListener("error", function (event) {
      var target = event.target;
      if (target && target.tagName === "IMG") fallbackImage(target);
    }, true);
    window.addEventListener("load", function () {
      var list = document.images;
      for (var i = 0; i < list.length; i++) {
        if (list[i].complete && list[i].naturalWidth === 0) fallbackImage(list[i]);
      }
    });
    // Some image hosts just stall the TCP/TLS handshake instead of returning
    // an error; don't leave those links blank forever.
    setTimeout(function () {
      var list = document.images;
      for (var i = 0; i < list.length; i++) {
        var img = list[i];
        if (img.getAttribute("loading") === "lazy") continue;
        if (!img.complete || img.naturalWidth === 0) fallbackImage(img);
      }
    }, 6000);
  </script>`;
  const styles = emailStyles(hasLightBackground(html));
  return `<!doctype html><html${htmlAttr}><head><base target="_blank">
    <meta http-equiv="Content-Security-Policy" content="${csp}">
    <style>${styles}</style>${head}</head><body${bodyAttr}>${body}${bridge}</body></html>`;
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

    let bound: Document | null = null;
    let observer: ResizeObserver | undefined;
    let images: HTMLImageElement[] = [];
    let measureTimer = 0;
    let last = 0;

    // Fallback for a frame whose injected script was blocked by a stricter
    // CSP: the parent can still see same-origin clicks.
    function onClick(event: MouseEvent) {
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
    }

    // ResizeObserver callbacks must not resize the frame synchronously: doing
    // so makes WebKit emit "ResizeObserver loop completed with undelivered
    // notifications" forever. Defer measuring to a macrotask and only commit
    // real changes; a timeout also runs when the window is hidden, unlike rAF.
    function measure() {
      measureTimer = 0;
      const current = frame?.contentDocument;
      if (!current || !current.body) return;
      if (current !== bound) {
        bind();
        return;
      }
      const body = current.body;
      // Measure the body, not the document element: the latter never reports
      // less than the iframe viewport, so the frame could only ever grow.
      const measured = Math.max(
        body.scrollHeight,
        Math.ceil(body.getBoundingClientRect().height),
      );
      if (measured <= 0) return;
      const next = Math.min(6000, Math.max(60, measured));
      if (Math.abs(next - last) >= 1) {
        last = next;
        setHeight(next);
      }
    }

    function update() {
      if (measureTimer) return;
      measureTimer = window.setTimeout(measure, 0);
    }

    function unbind() {
      observer?.disconnect();
      observer = undefined;
      images.forEach((image) => {
        image.removeEventListener("load", update);
        image.removeEventListener("error", update);
      });
      images = [];
      bound?.removeEventListener("click", onClick, true);
      bound = null;
    }

    function bind() {
      const current = frame?.contentDocument;
      if (!current) return;
      if (current !== bound) {
        unbind();
        bound = current;
        current.addEventListener("click", onClick, true);
        images = Array.from(current.images);
        images.forEach((image) => {
          image.addEventListener("load", update);
          image.addEventListener("error", update);
        });
        void current.fonts?.ready.then(update).catch(() => {});
        observer = new ResizeObserver(update);
        // Observing <html> would loop: its client height follows the iframe size.
        if (current.body) observer.observe(current.body);
      }
      update();
    }

    // The injected script posts the clicked link out of the frame; opening it
    // here keeps the sandbox in charge of the email HTML itself.
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow) return;
      const payload = event.data as {
        __noctLink?: unknown;
        __noctKey?: { code?: unknown; key?: unknown; shiftKey?: unknown } | null;
      } | null;
      const key = payload?.__noctKey;
      if (key && typeof key.code === "string") {
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            code: key.code,
            key: typeof key.key === "string" ? key.key : key.code,
            shiftKey: Boolean(key.shiftKey),
            bubbles: true,
            cancelable: true,
          }),
        );
        return;
      }
      const url = typeof payload?.__noctLink === "string" ? payload.__noctLink : "";
      if (/^(https?:|mailto:|tel:)/i.test(url)) void openExternal(url);
    };
    window.addEventListener("message", onMessage);
    frame.addEventListener("load", bind);

    // `srcdoc` can finish loading before passive effects run, so the load
    // event is not guaranteed; poll through the first layout window to catch
    // the document swap, then let images and ResizeObserver drive updates.
    const timers = [0, 50, 150, 400, 900, 1800].map((delay) =>
      window.setTimeout(bind, delay),
    );
    bind();

    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      if (measureTimer) window.clearTimeout(measureTimer);
      window.removeEventListener("message", onMessage);
      frame.removeEventListener("load", bind);
      unbind();
    };
  }, [doc]);

  return (
    <iframe
      ref={frameRef}
      className="html-frame"
      sandbox="allow-scripts allow-same-origin"
      srcDoc={doc}
      style={{ height }}
      title="Письмо в HTML"
    />
  );
});
