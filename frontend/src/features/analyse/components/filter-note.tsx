// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { LuListFilter } from "react-icons/lu";
import { activeDimensions, useInspectFilters, type FilterDimension } from "../lib/inspect-filters";

// Says an element is narrowed by its tab's filter elements: "filtered" when one
// of the dimensions they filter on is one the element uses.
export function FilterNote({ filteredBy }: { filteredBy: FilterDimension[] }) {
  const { filters } = useInspectFilters();
  const isFiltered = activeDimensions(filters).some((dimension) => filteredBy.includes(dimension));
  if (!isFiltered) return null;

  return (
    <span className="border-accent-500/50 bg-accent-600/15 text-accent-400 flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium">
      <LuListFilter size={10} />
      filtered
    </span>
  );
}
