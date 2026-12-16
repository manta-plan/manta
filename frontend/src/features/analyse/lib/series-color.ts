// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useMemo } from "react";
import { LOAD_SHEDDING } from "./carrier-roles";
import { CARRIER_GROUPS, carrierGroupOf } from "./inspect-filters";
import { BAR_COLOR, CARRIER_COLORS } from "../../project/lib/use-element-chart";
import { useProjectStore } from "../../project/store/project-store";
import { SHEDDING_QUANTITIES } from "./result-queries";

const SERIES_PALETTE = [
  "#5699ff",
  "#f2a541",
  "#3fae6a",
  "#e0703a",
  "#b07cf0",
  "#3dbfb0",
  "#e45f8c",
  "#9aa5b1",
];
const SHED_COLOR = "#e5484d";
const NAMED_COLORS: Record<string, string> = {
  Capex: BAR_COLOR,
  Opex: "#f2a541",
  [LOAD_SHEDDING]: SHED_COLOR,
  [SHEDDING_QUANTITIES.shed]: SHED_COLOR,
  [SHEDDING_QUANTITIES.firm]: "#8b93a1",
};

// The record's own carrier colours come first (PyPSA-Eur's tell CCGT from OCGT, solar from solar-hsat).
export function seriesColor(name: string, index: number, recordColors: Record<string, string>) {
  const group = carrierGroupOf(name);
  return (
    NAMED_COLORS[name] ??
    recordColors[name] ??
    CARRIER_COLORS[name] ??
    (group ? CARRIER_GROUPS.find((item) => item.id === group)?.color : undefined) ??
    SERIES_PALETTE[index % SERIES_PALETTE.length]
  );
}

/** The record's carrier colours, by carrier name. */
export function useRecordCarrierColors(): Record<string, string> {
  const carriers = useProjectStore((s) => s.record?.carriers);
  return useMemo(
    () =>
      Object.fromEntries(
        Object.values(carriers ?? {}).flatMap((carrier) =>
          carrier.color ? [[carrier.carrier, carrier.color]] : [],
        ),
      ),
    [carriers],
  );
}
