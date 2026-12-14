// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { AboutDialog } from "../../project/components/about-dialog";
import { BETA_LIMITS_TITLE, BetaLimitsDialog, TEST_DEPLOYMENT_URL } from "../beta-limits";
import { markBetaLimitsSeen } from "../beta-limits-seen";

const user = vi.hoisted(() => ({ id: null as string | null }));

vi.mock("../../tours/first-use", () => ({ useTourUserId: () => user.id }));
vi.mock("../../../utils/toasts", () => ({ showToast: vi.fn() }));
// Base UI's portal renders nothing on the server, so each part renders its children in place.
vi.mock("@base-ui/react/dialog", () => {
  const Part = ({ children }: { children?: ReactNode }) => <>{children}</>;
  const Root = ({ open, children }: { open: boolean; children?: ReactNode }) =>
    open ? <>{children}</> : null;
  return {
    Dialog: {
      Root,
      Portal: Part,
      Backdrop: Part,
      Popup: Part,
      Title: Part,
      Description: Part,
      Close: Part,
    },
  };
});

const LIMIT = "Nothing is backed up.";

describe("beta limits dialog", () => {
  beforeEach(() => {
    const entries = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => entries.get(key) ?? null,
        setItem: (key: string, value: string) => entries.set(key, value),
      },
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("shows the limits at a user's first sign-in", () => {
    user.id = "test|first";
    const html = renderToString(<BetaLimitsDialog />);

    expect(html).toContain(BETA_LIMITS_TITLE);
    expect(html).toContain(LIMIT);
    expect(html, "the limits link the deployment page").toContain(`href="${TEST_DEPLOYMENT_URL}"`);
  });

  it("does not show them again once dismissed", () => {
    user.id = "test|dismissed";
    markBetaLimitsSeen(user.id);

    expect(renderToString(<BetaLimitsDialog />)).toBe("");
  });

  it("does not show them before anyone signs in", () => {
    user.id = null;

    expect(renderToString(<BetaLimitsDialog />)).toBe("");
  });

  it("keeps the same limits on Help > About", () => {
    const html = renderToString(
      <Router ssrPath="/">
        <AboutDialog open onOpenChange={() => {}} />
      </Router>,
    );

    expect(html).toContain(LIMIT);
    expect(html).toContain(`href="${TEST_DEPLOYMENT_URL}"`);
  });
});
