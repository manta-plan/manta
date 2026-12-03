// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { execFileSync } from "node:child_process";
import { defineConfig } from "vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";

// The short git commit of the build, shown in feedback reports.
function appVersion() {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      stdio: ["ignore", "pipe", "ignore"],
    })
      .toString()
      .trim();
  } catch {
    return "unknown";
  }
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
    },
    server: {
      proxy: {
        "/v1": "http://127.0.0.1:8000",
        "/quack": quackUrl,
      },
    },
  };
});
