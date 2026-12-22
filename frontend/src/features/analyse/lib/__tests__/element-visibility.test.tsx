// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { useRef } from "react";
import { describe, expect, it } from "vitest";
import { useHasBeenNear } from "../element-visibility";

function Cell({ isDeferred }: { isDeferred: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  return <div ref={ref}>{String(useHasBeenNear(ref, isDeferred))}</div>;
}

describe("useHasBeenNear", () => {
  it("is true for a cell that is not deferred", () => {
    expect(renderToStaticMarkup(<Cell isDeferred={false} />)).toContain("true");
  });

  it("is true where the browser cannot observe intersections, so a deferred cell still loads", () => {
    expect(typeof IntersectionObserver, "these tests run without a DOM").toBe("undefined");
    expect(renderToStaticMarkup(<Cell isDeferred />)).toContain("true");
  });
});
