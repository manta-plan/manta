// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useLevelStore } from "../level-store";
import { asDurationCurve, type ChartSpec } from "./spec";

/** A loaded chart as DurationSwitch says to show it. */
export function useShownSpec(spec: ChartSpec | null): ChartSpec | null {
  const isDurationCurve = useLevelStore((s) => s.isDurationCurve);
  return spec && isDurationCurve ? asDurationCurve(spec) : spec;
}
