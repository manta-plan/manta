// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

// @vitest-environment happy-dom

import { afterEach, expect, it, vi } from "vitest";
import { downloadFile } from "../download-file";

afterEach(() => void vi.restoreAllMocks());

it("saves the file under its name and releases its URL", () => {
  const saved: string[] = [];
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:made");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
    function (this: HTMLAnchorElement) {
      saved.push(`${this.download} from ${this.href}`);
    },
  );
  downloadFile("Supply.png", new Blob(["png"]));
  expect(saved).toEqual(["Supply.png from blob:made"]);
  expect(revoke, "the browser can free the image").toHaveBeenCalledExactlyOnceWith("blob:made");
});
