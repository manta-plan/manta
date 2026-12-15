// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useMemo } from "react";
import { useCarrierRoles } from "../../analyse/lib/carrier-roles";
import { useShownData } from "../../project/lib/record-data";
import { useProjectStore } from "../../project/store/project-store";
import { useLevelPage } from "../level-page-context";
import { scopeKey } from "../level-sql";
import { useLevelStore } from "../level-store";
import { Caption, ChartEmpty, ChartLoading, ChartSelect, CsvButton } from "./controls";
import { DrawerFrame } from "./drawer-frame";
import { SpecChart } from "./spec-chart";
import { NEUTRAL } from "./spec";
import { statisticsFor, type StatisticContext } from "./statistics";

const PLOT_HEIGHT = 240;

export function StatisticsView({ inspect }: { inspect: boolean }) {
  const { level, scope } = useLevelPage();
  const chosen = useLevelStore((s) => s.chartStatistic);
  const setChosen = useLevelStore((s) => s.setChartStatistic);
  const record = useProjectStore((s) => s.record);
  const { shedding } = useCarrierRoles(record?.handle.project ?? null);
  const statistics = useMemo(() => statisticsFor(level, inspect), [level, inspect]);
  const statistic = statistics.find((item) => item.label === chosen) ?? statistics[0];

  const carriers = record?.carriers;
  const carrier = useCallback<StatisticContext["carrier"]>(
    (name) => {
      const known = name ? carriers?.[name] : undefined;
      return { name: known?.niceName || name || "(no carrier)", color: known?.color || NEUTRAL };
    },
    [carriers],
  );
  const priceUnit = record?.info.manifest.attributes.marginal_price?.unit ?? "€/MWh";
  const data = useShownData(
    "level-chart-statistic",
    scope && statistic ? [scopeKey(scope), statistic.label, inspect, shedding] : null,
    (handle) => statistic!.load({ handle, scope: scope!, shedding, carrier, priceUnit }),
  );

  const items = statistics.map((item) => ({
    value: item.label,
    label: item.label,
    group: item.result ? "Run results" : "Inputs",
  }));
  const spec = data.status === "ready" ? data.data : null;

  let body;
  if (!statistic)
    body = (
      <ChartEmpty
        title="No statistics here"
        detail="Switch to Attributes to chart a time series of the entities above."
      />
    );
  else if (data.status === "error")
    body = <ChartEmpty title="The chart couldn't be read" detail={data.error} />;
  else if (data.status === "loading") body = <ChartLoading height={PLOT_HEIGHT} />;
  else if (!spec)
    body = (
      <ChartEmpty
        title="Nothing to plot"
        detail="No entity at this level has the values this statistic needs."
      />
    );
  else
    body = (
      <div className={data.refreshing ? "opacity-60 transition-opacity" : ""}>
        <Caption>{statistic.note}</Caption>
        <SpecChart spec={spec} height={PLOT_HEIGHT} />
      </div>
    );

  return (
    <DrawerFrame
      mode="statistics"
      statisticsOn
      controls={
        statistics.length > 0 && (
          <ChartSelect
            ariaLabel="Choose a statistic"
            placeholder="Choose a statistic…"
            value={statistic?.label ?? null}
            items={items}
            onChange={setChosen}
          />
        )
      }
      actions={spec && statistic && <CsvButton spec={spec} name={statistic.label} />}
    >
      {body}
    </DrawerFrame>
  );
}
