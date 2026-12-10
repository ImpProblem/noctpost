import { createRoot } from "react-dom/client";
import App from "./App";
import { useMail } from "./state/store";
import "./styles/tokens.css";
import "./styles/app.css";

const container = document.getElementById("root");
if (!container) throw new Error("root element missing");

// Dev-only handle for visual QA in a plain browser (`npm run dev`).
if (import.meta.env.DEV) {
  (window as unknown as { __noct: typeof useMail }).__noct = useMail;
}

createRoot(container).render(<App />);
