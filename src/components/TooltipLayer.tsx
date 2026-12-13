import { useEffect, useRef, useState } from "react";

interface Tip {
  text: string;
  x: number;
  y: number;
  side: "right" | "bottom";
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
        const side = rect.left < 90 ? "right" : "bottom";
        setTip({
          text,
          x: side === "right" ? rect.right + 8 : rect.left + rect.width / 2,
          y: side === "right" ? rect.top + rect.height / 2 : rect.bottom + 8,
          side,
        });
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
    const apply = () => {
      document.querySelectorAll<HTMLElement>("[data-tip]").forEach((element) => {
        if (element.getAttribute("aria-label") || element.textContent?.trim()) return;
        const text = element.dataset.tip?.trim();
        if (text) element.setAttribute("aria-label", text);
      });
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-tip"],
    });
    return () => observer.disconnect();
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
