// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useMemo } from "react";
import { useProjectStore } from "../../project/store/project-store";
import { useLevelPage } from "../level-page-context";
import { useLevelStore } from "../level-store";
import { useLevelData } from "../use-level-data";
import {
  Caption,
  ChartEmpty,
  ChartLoading,
  ChartSelect,
  CsvButton,
  DurationNote,
  DurationSwitch,
} from "./controls";
import { DrawerFrame } from "./drawer-frame";
import { SpecChart } from "./spec-chart";
import { hasDurationCurve, NEUTRAL } from "./spec";
import { useShownSpec } from "./use-shown-spec";
import { statisticsFor, type StatisticContext } from "./statistics";

const PLOT_HEIGHT = 240;

export function StatisticsView({ inspect }: { inspect: boolean }) {
  const { level, scope } = useLevelPage();
  const chosen = useLevelStore((s) => s.chartStatistic);
  const setChosen = useLevelStore((s) => s.setChartStatistic);
  const record = useProjectStore((s) => s.record);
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
  const data = useLevelData(
    "level-chart-statistic",
    scope,
    statistic ? [statistic.label, inspect] : null,
    (context) => statistic!.load({ ...context, carrier, priceUnit }),
  );

  const items = statistics.map((item) => ({
    value: item.label,
    label: item.label,
    group: item.result ? "Run results" : "Inputs",
  }));
  const spec = data.status === "ready" ? data.data : null;
  const shown = useShownSpec(spec);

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
  else if (!shown)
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
        <DurationNote spec={shown} />
        <SpecChart spec={shown} height={PLOT_HEIGHT} />
      </div>
    );

  return (
    <DrawerFrame
      mode="statistics"
      statisticsOn
      controls={
        statistics.length > 0 && (
          <>
            <ChartSelect
              ariaLabel="Choose a statistic"
              placeholder="Choose a statistic…"
              value={statistic?.label ?? null}
              items={items}
              onChange={setChosen}
              tourId="statistic-list"
            />
            {spec && hasDurationCurve(spec) && <DurationSwitch />}
          </>
        )
      }
      actions={shown && statistic && <CsvButton spec={shown} name={statistic.label} />}
    >
      {body}
    </DrawerFrame>
  );
}
