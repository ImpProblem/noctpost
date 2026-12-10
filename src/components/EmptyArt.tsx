import { useState } from "react";

/**
 * Illustration from `public/`. Stays invisible until the file actually loads,
 * so a missing asset never shows a broken-image icon.
 */
export function EmptyArt({ file, className }: { file: string; className?: string }) {
  const [state, setState] = useState<"loading" | "ok" | "missing">("loading");

  if (state === "missing") return null;

  return (
    <img
      src={`/${file}`}
      alt=""
      aria-hidden="true"
      className={className}
      style={state === "ok" ? undefined : { display: "none" }}
      onLoad={() => setState("ok")}
      onError={() => setState("missing")}
    />
  );
}
