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
});
