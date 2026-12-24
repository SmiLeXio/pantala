import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import App from "./app/App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { perfMark } from "./lib/perf";
import "./styles/index.css";

perfMark("boot");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
