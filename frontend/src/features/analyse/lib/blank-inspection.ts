// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useProjectStore } from "../../project/store/project-store";
import { defaultQuery } from "./custom-query";
import { newCustomItem, type CustomItem } from "./element-sets";
import { queryTableInfo } from "./record-result-source";
import { builtInQuery } from "./result-queries";

/**
 * A custom element as a blank inspection starts with: supply by carrier.
 * Its map view is seeded from the main Build map, so switching it to a map
 * opens over the area the user was looking at.
 */
export function blankCustomItem(): CustomItem {
  return newCustomItem({
    title: "",
    subtitle: "",
    query: defaultQuery(queryTableInfo(builtInQuery("supply")!)),
    chart: "bar",
    mapViewState: useProjectStore.getState().viewState,
  });
}
