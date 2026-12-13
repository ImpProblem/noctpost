import { useEffect, useRef, useState } from "react";

const STYLES = `
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #0b0d11; color-scheme: dark; max-width: 100%; overflow-x: hidden; }
  body {
    color: #d3d8e0;
    font: 14px/1.62 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", sans-serif;
    word-break: break-word;
    overflow-wrap: anywhere;
  }
  div { max-width: 100%; }
  a { color: #c4b5fd; text-decoration: none; border-bottom: 1px solid rgba(167,139,250,.35); }
  img, video { max-width: 100%; height: auto; }
  table { max-width: 100%; border-collapse: collapse; }
  td, th { overflow-wrap: anywhere; }
  blockquote {
    margin: 8px 0; padding-left: 10px;
    border-left: 2px solid #2a2f37; color: #a2aab7;
  }
  pre, code { font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: 12.5px; }
  pre { max-width: 100%; white-space: pre-wrap; overflow-wrap: anywhere; }
  h1, h2, h3 { font-size: 16px; line-height: 1.3; margin: 12px 0 6px; }
`;

function buildDocument(html: string, allowImages: boolean): string {
  // No scripts, ever. Remote images only when the user opts in.
  const images = allowImages ? "http: https: data: cid:" : "data: cid:";
  const csp = `default-src 'none'; img-src ${images}; style-src 'unsafe-inline'; font-src data:; media-src 'none';`;
  return `<!doctype html><html><head><base target="_blank">
    <meta http-equiv="Content-Security-Policy" content="${csp}">
    <style>${STYLES}</style></head><body>${html}</body></html>`;
}

/**
 * Email HTML in a sandbox without scripts. Remote images are blocked by CSP
 * until `allowImages` flips, which is the tracking-pixel defence.
 */
export function HtmlBody({ html, allowImages }: { html: string; allowImages: boolean }) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(120);
  const [revision, setRevision] = useState(0);
  const doc = buildDocument(html, allowImages);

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
      setHeight(Math.min(6000, Math.max(60, body.scrollHeight)));
    };
    update();
    observer = new ResizeObserver(update);
    if (document.body) observer.observe(document.body);
    return () => observer?.disconnect();
  }, [doc, revision]);

  return (
    <iframe
      ref={frameRef}
      className="html-frame"
      sandbox="allow-same-origin"
      srcDoc={doc}
      style={{ height }}
      onLoad={() => setRevision((value) => value + 1)}
      title="Письмо в HTML"
    />
  );
}
