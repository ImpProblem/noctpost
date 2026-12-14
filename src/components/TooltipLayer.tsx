import { useEffect, useRef, useState } from "react";

interface Tip {
  text: string;
  x: number;
  y: number;
  side: "right" | "bottom" | "top";
}

const DELAY_MS = 700;

/** Fast tooltips for `[data-tip]`; native `title` waits ~2 seconds. */
export function TooltipLayer() {
  const [tip, setTip] = useState<Tip | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const current = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const hide = () => {
      window.clearTimeout(timer.current);
      current.current = null;
      setTip(null);
    };

    const over = (event: MouseEvent) => {
      const element = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-tip]");
      if (!element || element === current.current) return;
      current.current = element;
      window.clearTimeout(timer.current);
      setTip(null);
      timer.current = window.setTimeout(() => {
        const text = element.dataset.tip?.trim();
        if (!text) return;
        const rect = element.getBoundingClientRect();
        const width = Math.min(280, Math.max(60, text.length * 6.2 + 16));
        const height = 26;
        const below = rect.bottom + 8 + height <= window.innerHeight - 8;
        const side: Tip["side"] =
          rect.left < 90 ? "right" : below ? "bottom" : "top";
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        const x =
          side === "right"
            ? rect.right + 8
            : Math.min(
                window.innerWidth - width / 2 - 8,
                Math.max(width / 2 + 8, centerX),
              );
        const y =
          side === "right"
            ? Math.min(
                window.innerHeight - height / 2 - 8,
                Math.max(height / 2 + 8, centerY),
              )
            : side === "bottom"
              ? rect.bottom + 8
              : rect.top - 8;
        setTip({ text, x, y, side });
      }, DELAY_MS);
    };

    const out = (event: MouseEvent) => {
      const element = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-tip]");
      if (element && element === current.current) hide();
    };

    document.addEventListener("mouseover", over);
    document.addEventListener("mouseout", out);
    document.addEventListener("mousedown", hide);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("blur", hide);

    return () => {
      document.removeEventListener("mouseover", over);
      document.removeEventListener("mouseout", out);
      document.removeEventListener("mousedown", hide);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("blur", hide);
      window.clearTimeout(timer.current);
    };
  }, []);

  // Icon-only buttons rely on data-tip for their visible hint; give them the
  // same text as an accessible name for keyboard and screen-reader users.
  useEffect(() => {
    const apply = (root: ParentNode) => {
      const set = (element: Element) => {
        if (!(element instanceof HTMLElement)) return;
        if (element.getAttribute("aria-label") || element.textContent?.trim()) return;
        const text = element.dataset.tip?.trim();
        if (text) element.setAttribute("aria-label", text);
      };
      if (root instanceof HTMLElement && root.matches("[data-tip]")) set(root);
      root.querySelectorAll?.("[data-tip]").forEach(set);
    };
    apply(document.body);
    // Batch DOM additions into one animation-frame pass: a virtualized list or
    // a sync can insert dozens of rows at once.
    let scheduled = 0;
    const pending = new Set<HTMLElement>();
    const flush = () => {
      scheduled = 0;
      for (const node of pending) apply(node);
      pending.clear();
    };
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        record.addedNodes.forEach((node) => {
          if (node instanceof HTMLElement) pending.add(node);
        });
      }
      if (pending.size > 0 && !scheduled) {
        scheduled = window.requestAnimationFrame(flush);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      if (scheduled) window.cancelAnimationFrame(scheduled);
    };
  }, []);

  if (!tip) return null;

  return (
    <div
      className={`fast-tip ${tip.side}`}
      style={{ left: tip.x, top: tip.y }}
      role="tooltip"
    >
      {tip.text}
    </div>
  );
}
