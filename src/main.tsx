import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import App from "./app/App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { installAutoHideScrollbars } from "./lib/autoHideScrollbars";
import { perfMark } from "./lib/perf";
import "./styles/index.css";

perfMark("boot");
installAutoHideScrollbars();

// The app provides its own context menus where needed; disable WebView2's
// browser context menu globally so right-clicking never falls back to it.
window.addEventListener("contextmenu", (event) => event.preventDefault(), true);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
