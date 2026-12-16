import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";

// Development-only previews (?preview=battle | crests); stripped from production builds.
const preview = import.meta.env.DEV ? new URLSearchParams(location.search).get("preview") : null;
const Preview = import.meta.env.DEV ? lazy(() => import("./dev/Preview").then((m) => ({ default: m.Preview }))) : null;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {preview && Preview ? (
      <Suspense fallback={null}>
        <Preview kind={preview} />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
);
