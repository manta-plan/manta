// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import App from "../../../App";
import type { SessionUser } from "../../auth/session";

const session = vi.hoisted(() => ({ user: null as SessionUser | null }));

vi.mock("../../auth/session", () => ({
  useSessionUser: () => session.user,
}));
vi.mock("../../../pages/home", () => ({ HomePage: () => "home page" }));
vi.mock("../../../pages/project", () => ({ ProjectPage: () => "project page" }));

/** The markup of the app on its first render at /privacy, and where the router was sent. */
function renderPrivacy() {
  const ssrContext: { redirectTo?: string } = {};
  const html = renderToString(
    <Router ssrPath="/privacy" ssrContext={ssrContext}>
      <App />
    </Router>,
  );
  return { html, redirectTo: ssrContext.redirectTo };
}

beforeEach(() => {
  session.user = null;
});

describe("/privacy", () => {
  it("opens for a signed-out visitor", () => {
    const { html, redirectTo } = renderPrivacy();

    expect(redirectTo, "a signed-out visitor stays on /privacy").toBeUndefined();
    expect(html).toContain("Privacy notice");
  });

  it("opens for a signed-in user", () => {
    session.user = { username: "tester", claims: { sub: "user-a", iss: "test" } };
    const { html, redirectTo } = renderPrivacy();

    expect(redirectTo, "a signed-in user stays on /privacy").toBeUndefined();
    expect(html).toContain("Privacy notice");
  });
});
