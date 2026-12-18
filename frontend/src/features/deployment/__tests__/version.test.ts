// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it } from "vitest";
import { getDeploymentNotice, resetDeploymentNotice } from "../notice";
import { checkVersion } from "../version";

function answer(commit: string | null) {
  return new Response("{}", { headers: commit === null ? {} : { "X-Manta-Commit": commit } });
}

beforeEach(resetDeploymentNotice);

describe("checkVersion", () => {
  it("says nothing while the backend runs the commit of the bundle", () => {
    checkVersion(answer("2fb8604a1c3d4e5f60718293a4b5c6d7e8f90123"), "2fb8604");

    expect(getDeploymentNotice()).toBeNull();
  });

  it("announces a new version when the backend runs another commit", () => {
    checkVersion(answer("319605aa1c3d4e5f60718293a4b5c6d7e8f90123"), "2fb8604");

    expect(getDeploymentNotice()).toBe("new-version");
  });

  it.each([
    ["a response without the header", null, "2fb8604"],
    ["an image tag that is no commit", "latest", "2fb8604"],
    ["a bundle that does not know its commit", "2fb8604a1c", "unknown"],
  ])("says nothing for %s", (_, commit, bundleCommit) => {
    checkVersion(answer(commit), bundleCommit);

    expect(getDeploymentNotice()).toBeNull();
  });
});
