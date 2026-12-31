// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { Router } from "wouter";
import { describe, expect, it, vi } from "vitest";
import { COMMUNITY_URL } from "../../../../components/documentation-link";
import { WelcomeDialog } from "../welcome-dialog";

vi.mock("../../../tours/first-use", () => ({ markTourSeen: vi.fn(), useTourUserId: () => null }));
// Base UI's portal renders nothing on the server, so each part renders its children in place.
vi.mock("@base-ui/react/dialog", () => {
  const Part = ({ children }: { children?: ReactNode }) => <>{children}</>;
  const Root = ({ open, children }: { open: boolean; children?: ReactNode }) =>
    open ? <>{children}</> : null;
  return {
    Dialog: { Root, Portal: Part, Backdrop: Part, Popup: Part, Title: Part, Description: Part },
  };
});
vi.mock("../../store/project-store", () => ({
  useProjectStore: <T,>(select: (state: { isWelcomeDialogOpen: boolean }) => T) =>
    select({ isWelcomeDialogOpen: true }),
}));
vi.mock("../../../../components/dialog-support-actions", () => ({
  DialogSupportActions: () => null,
}));

describe("WelcomeDialog", () => {
  it("names the four stages without explaining them, as the tour does", () => {
    const html = renderToString(
      <Router ssrPath="/project/p/build">
        <WelcomeDialog />
      </Router>,
    );

    expect(html).toContain("Build, Run, Inspect and Analyse");
    expect(html, "no list of the stages").not.toContain("<li");
  });

  it("points to the feedback button and the community forum", () => {
    const html = renderToString(
      <Router ssrPath="/project/p/build">
        <WelcomeDialog />
      </Router>,
    );
    const link = html.match(/<a [^>]*>community forum<\/a>/)?.[0] ?? "";

    expect(html).toContain("Send them with the feedback button");
    expect(link, "the welcome dialog links the forum").toContain(`href="${COMMUNITY_URL}"`);
    expect(link).toContain('target="_blank"');
    expect(link).toContain('rel="noopener noreferrer"');
  });
});
