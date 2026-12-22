// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import App from "../App";
import type { SessionUser } from "../features/auth/session";

const session = vi.hoisted(() => ({ user: null as SessionUser | null, expired: false }));

vi.mock("../features/auth/session", () => ({
  useSessionUser: () => session.user,
  isSessionExpired: () => session.expired,
}));
vi.mock("../pages/home", () => ({ HomePage: () => "home page" }));
vi.mock("../pages/project", () => ({ ProjectPage: () => "project page" }));

function renderRoute(path: string) {
  const ssrContext: { redirectTo?: string } = {};
  const html = renderToString(
    <Router ssrPath={path} ssrContext={ssrContext}>
      <App />
    </Router>,
  );
  return { html, redirectTo: ssrContext.redirectTo };
}

beforeEach(() => {
  session.user = null;
  session.expired = false;
});

describe("sign-in after an expired session", () => {
  it.each([true, false])(
    "shows the expiry notice only when the session expired (%s)",
    (expired) => {
      session.expired = expired;

      const { html } = renderRoute("/login");

      expect(html.includes("Your session expired")).toBe(expired);
    },
  );
});

describe("signed-out project links", () => {
  it.each(["/project/p", "/project/p/run", "/project/p/inspect/component:Generator?scenario=a"])(
    "renders sign-in at %s without redirecting or exposing the project",
    (path) => {
      const { html, redirectTo } = renderRoute(path);
      expect(redirectTo).toBeUndefined();
      expect(html).toContain("Log in to your account");
      expect(html).not.toContain("project page");
    },
  );
});

describe("/privacy", () => {
  it("opens for a signed-out visitor", () => {
    const { html, redirectTo } = renderRoute("/privacy");

    expect(redirectTo, "a signed-out visitor stays on /privacy").toBeUndefined();
    expect(html).toContain("Privacy notice");
  });

  it("opens for a signed-in user", () => {
    session.user = { username: "tester", claims: { sub: "user-a", iss: "test" } };
    const { html, redirectTo } = renderRoute("/privacy");

    expect(redirectTo, "a signed-in user stays on /privacy").toBeUndefined();
    expect(html).toContain("Privacy notice");
  });
});
