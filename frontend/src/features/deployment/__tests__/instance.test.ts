// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it } from "vitest";
import { checkInstance, forgetInstance } from "../instance";
import { getDeploymentNotice, resetDeploymentNotice } from "../notice";

function answer(instanceId: string | null) {
  return new Response("{}", {
    headers: instanceId === null ? {} : { "X-Manta-Instance-Id": instanceId },
  });
}

beforeEach(() => {
  forgetInstance();
  resetDeploymentNotice();
});

describe("checkInstance", () => {
  it("says nothing while the instance is the one that answered first", () => {
    checkInstance(answer("instance-1"));
    checkInstance(answer("instance-1"));

    expect(getDeploymentNotice()).toBeNull();
  });

  it("announces a reset when another instance answers", () => {
    checkInstance(answer("instance-1"));
    checkInstance(answer("instance-2"));

    expect(getDeploymentNotice()).toBe("instance-reset");
  });

  it("ignores a response without the header", () => {
    checkInstance(answer("instance-1"));
    checkInstance(answer(null));

    expect(getDeploymentNotice()).toBeNull();
  });

  it("does not take the first response without the header for an instance", () => {
    checkInstance(answer(null));
    checkInstance(answer("instance-2"));
    checkInstance(answer("instance-2"));

    expect(getDeploymentNotice()).toBeNull();
  });
});
