// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { expect, it, vi } from "vitest";
import { blankCustomItem } from "../blank-inspection";
import { parseQuerySql } from "../custom-query";
import { queryTableInfo } from "../record-result-source";
import { BUILT_IN_QUERIES } from "../result-queries";

vi.mock("../../../project/store/project-store", () => ({
  useProjectStore: { getState: () => ({ viewState: {} }) },
}));

it("starts a new chart on SQL that the builder reads back", () => {
  const { sql, query } = blankCustomItem();
  expect(
    parseQuerySql(sql, BUILT_IN_QUERIES.map(queryTableInfo)),
    "a new chart names only columns its table has",
  ).toEqual({ ok: true, query });
});
