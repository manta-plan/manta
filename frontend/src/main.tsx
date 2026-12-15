// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.tsx";
import { showDeploymentNotice } from "./features/deployment/notice";

// Leftover of the removed default-project cache (`manta.defaultProjectUuid.<sub>`).
try {
  Object.keys(window.localStorage)
    .filter((key) => key.startsWith("manta.defaultProjectUuid."))
    .forEach((key) => window.localStorage.removeItem(key));
} catch {
  // Storage can be blocked; nothing to clean up then.
}

// A deployment removes the lazy-loaded chunks of the bundle that a tab still runs.
window.addEventListener("vite:preloadError", () => showDeploymentNotice("new-version"));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
