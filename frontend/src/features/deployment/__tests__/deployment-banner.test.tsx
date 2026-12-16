// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { DeploymentBanner } from "../deployment-banner";
import { resetDeploymentNotice, showDeploymentNotice } from "../notice";

beforeEach(() => {
  resetDeploymentNotice();
});

describe("DeploymentBanner", () => {
  it("shows nothing while no deployment has changed the instance", () => {
    expect(renderToStaticMarkup(<DeploymentBanner />)).toBe("");
  });

  it("tells the user that the instance was reset and offers a refresh", () => {
    showDeploymentNotice("instance-reset");

    const html = renderToStaticMarkup(<DeploymentBanner />);

    expect(html).toContain('role="alert"');
    expect(html).toContain("Manta was reset");
    expect(html).toContain("sign in again");
    expect(html).toContain(">Refresh</button>");
  });

  it("says that Manta is restarting, with nothing to press", () => {
    showDeploymentNotice("restarting");

    const html = renderToStaticMarkup(<DeploymentBanner />);

    expect(html).toContain("Manta is restarting");
    expect(html).not.toContain("<button");
  });

  it("offers a refresh for a new version", () => {
    showDeploymentNotice("new-version");

    const html = renderToStaticMarkup(<DeploymentBanner />);

    expect(html).toContain("A new version of Manta is available");
    expect(html).toContain(">Refresh</button>");
  });

  it("keeps the notice that says more", () => {
    showDeploymentNotice("instance-reset");
    showDeploymentNotice("restarting");

    expect(renderToStaticMarkup(<DeploymentBanner />)).toContain("Manta was reset");
  });
});
