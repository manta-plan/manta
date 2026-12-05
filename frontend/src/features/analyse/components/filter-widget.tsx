// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { LuListFilter } from "react-icons/lu";
import { itemHeight } from "../lib/dashboard-layout";
import { useWidgetItem } from "../lib/widget-set-context";
import type { FilterItem } from "../lib/widget-sets";

// A placeholder for the control that will filter its tab: it holds a place on the grid.
export function FilterWidget({ item }: { item: FilterItem }) {
  const widgetItem = useWidgetItem();
  const hasFixedHeight = widgetItem !== null && itemHeight(widgetItem.item) !== null;
  return (
    <section
      className={`border-surface-600 bg-surface-900 flex w-full items-center gap-3 border border-dashed px-4 py-3 ${hasFixedHeight ? "h-full" : "shrink-0"}`}
    >
      <LuListFilter size={14} className="text-surface-500 shrink-0" />
      <div className="min-w-0">
        <div className="text-surface-100 truncate text-[12px] font-medium">{item.label}</div>
        <div className="text-surface-400 text-[11px]">
          Dropdown, multi-select or slider that visitors use to filter this tab. Coming soon.
        </div>
      </div>
    </section>
  );
}
