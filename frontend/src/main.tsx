import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import { ErrorBoundary } from "@/components/shared/ErrorBoundary";
import { reportError } from "@/services/api";
import { language } from "@/lib/i18n";

document.documentElement.lang = language;

if (import.meta.env.PROD) {
  const reported = new Set<string>();
  const report = (error: unknown) => {
    const { message, stack } = error instanceof Error ? error : new Error(String(error));
    if (reported.has(message) || reported.size >= 5) return;
    reported.add(message);
    reportError(message, stack);
  };
  window.addEventListener("error", (e) => report(e.error ?? e.message));
  window.addEventListener("unhandledrejection", (e) => report(e.reason));

  navigator.serviceWorker?.register("/sw.js").catch(() => {
    // Private windows, for one. The app just won't open offline.
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
