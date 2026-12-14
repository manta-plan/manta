// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useLevelPage } from "../level-page-context";
import { useLevelStore } from "../level-store";
import { Tile } from "./tile";
import { levelTiles } from "./tiles-by-level";
import { useTileInputs, useTileResults } from "./tile-queries";

// The level's stat tiles: one read of the inputs (and on Inspect one of the
// run result), then the tiles the level shows (tilesByLevel).

export function LevelTiles() {
  const { level, stage, result, scope, openLevel } = useLevelPage();
  const timeWindow = useLevelStore((s) => s.timeWindow);
  const results = stage === "inspect" && result !== null;
  const inputs = useTileInputs(scope, results);
  const runResults = useTileResults(scope, results);
  const tiles = levelTiles({
    level,
    results,
    stage,
    period: scope?.period ?? "",
    windowLabel: timeWindow?.label ?? "full span",
    inputs,
    runResults,
    open: openLevel,
  });
  return (
    <section
      data-tour="summary"
      aria-label="Figures"
      className="@container grid shrink-0 auto-cols-[minmax(108px,1fr)] grid-flow-col gap-1 overflow-x-auto min-[1200px]:gap-2"
    >
      {tiles.map((spec) => (
        <Tile key={spec.key} spec={spec} />
      ))}
    </section>
  );
}
