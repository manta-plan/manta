// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { execFileSync } from "node:child_process";
import { defineConfig } from "vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";

function git(...args: string[]) {
  try {
    return execFileSync("git", args, { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return "";
  }
}

// The git commit of the build and its date, shown in the About dialog and in
// feedback reports. A Docker build has no .git, so frontend/Dockerfile passes
// them in as GIT_COMMIT and GIT_COMMIT_DATE.
function appVersion() {
  const commit = process.env.GIT_COMMIT || git("rev-parse", "HEAD");
  return commit ? commit.slice(0, 7) : "unknown";
}

function appCommitDate() {
  return process.env.GIT_COMMIT_DATE || git("log", "-1", "--format=%cI") || "";
}

// https://vite.dev/config/
export default defineConfig(() => {
  // The Quack traffic of a datarecord session goes through the Caddy of the
  // compose stack's frontend, which asks the backend before it forwards (see
  // frontend/Caddyfile). Set QUACK_PROXY_URL if that Caddy is not on port 80.
  const quackUrl = process.env.QUACK_PROXY_URL ?? "http://127.0.0.1:80";

  return {
    plugins: [tailwindcss(), react(), babel({ presets: [reactCompilerPreset()] })],
    define: {
      __APP_VERSION__: JSON.stringify(appVersion()),
      __APP_COMMIT_DATE__: JSON.stringify(appCommitDate()),
    },
    server: {
      proxy: {
        "/v1": "http://127.0.0.1:8000",
        "/quack": quackUrl,
      },
    },
  };
});
