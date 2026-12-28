// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useMemo, useState, type ReactNode } from "react";
import { LuChartLine, LuDownload, LuTable, LuX } from "react-icons/lu";
import { Segmented, type SegmentedOption } from "../../../components/segmented";
import { useProjectStore } from "../../project/store/project-store";
import { useLevelPage } from "../level-page-context";
import { useLevelStore } from "../level-store";
import { useLevelData } from "../use-level-data";
import { pickInfos, type PickInfo } from "./attributes";
import { loadAxis, loadPicked } from "./chart-sql";
import { ChartEmpty, ChartLoading, DurationNote, DurationSwitch, IconButton } from "./controls";
import { DrawerFrame } from "./drawer-frame";
import { SeriesTable } from "./series-table";
import { SpecChart } from "./spec-chart";
import {
  asDurationCurve,
  distributionOf,
  downloadCsv,
  durationCurves,
  hasDurationCurve,
  LINE_THRESHOLD,
  timeIso,
  type ChartSpec,
} from "./spec";

// The series picked in the table: a chip per series, one plot per unit
// (beyond the line threshold, that unit's plot is a distribution and its
// chips hide), the Chart | Table switch, the duration curve switch and a wide CSV
// of what shows.

export type PickedShape = "chart" | "table";

const SHAPES: SegmentedOption<PickedShape>[] = [
  { value: "chart", label: "Chart", icon: LuChartLine, title: "The picked series as lines" },
  {
    value: "table",
    label: "Table",
    icon: LuTable,
    title: "The picked series as a table of values",
  },
];

/** Chart | Table: how the picked series show. */
export function ShapeSwitch({
  shape,
  onChange,
}: {
  shape: PickedShape;
  onChange: (shape: PickedShape) => void;
}) {
  return (
    <Segmented
      ariaLabel="Show the picked series as"
      value={shape}
      onChange={onChange}
      options={SHAPES}
    />
  );
}

export function PickedView({
  inspect,
  controls,
  statisticsOn,
}: {
  inspect: boolean;
  controls: ReactNode;
  statisticsOn: boolean;
}) {
  const { scope } = useLevelPage();
  const record = useProjectStore((s) => s.record);
  const picked = useLevelStore((s) => s.pickedSeries);
  const toggle = useLevelStore((s) => s.togglePickedSeries);
  const setPicked = useLevelStore((s) => s.setPickedSeries);
  const isDurationCurve = useLevelStore((s) => s.isDurationCurve);
  const [shape, setShape] = useState<PickedShape>("chart");
  const infos = useMemo(() => pickInfos(picked, record?.info.manifest), [picked, record]);
  // Results aren't in a scenario's registration: in Build only inputs are read.
  const readable = useMemo(() => infos.filter((info) => inspect || !info.result), [infos, inspect]);

  const data = useLevelData(
    "level-chart-picked",
    scope,
    [JSON.stringify(readable.map((info) => info.query))],
    async (context) => {
      const [axis, values] = await Promise.all([
        loadAxis(context),
        loadPicked(
          context,
          readable.map((info) => info.query),
        ),
      ]);
      return { axis, values };
    },
  );

  const units = [...new Set(readable.map((info) => info.unit))];
  const countOf = (unit: string) => readable.filter((info) => info.unit === unit).length;
  const chips = readable.filter((info) => countOf(info.unit) <= LINE_THRESHOLD);
  const valuesOf = (info: PickInfo) =>
    data.status === "ready" ? (data.data.values[readable.indexOf(info)] ?? []) : [];

  const axis = data.status === "ready" ? data.data.axis : { times: [], weights: [] };
  const plots = (shape === "table" ? [] : units).map((unit) => {
    const group = readable.filter((info) => info.unit === unit);
    const many = group.length > LINE_THRESHOLD;
    const spec: ChartSpec = many
      ? {
          kind: "time",
          unit,
          times: axis.times,
          weights: axis.weights,
          series: [],
          distribution: distributionOf(group.map(valuesOf)),
        }
      : {
          kind: "time",
          unit,
          times: axis.times,
          weights: axis.weights,
          series: group.map((info) => ({
            name: info.label,
            color: info.color,
            values: valuesOf(info),
          })),
        };
    return { unit, group, many, spec };
  });
  const canSwitch = plots.length > 0 && plots.every((plot) => hasDurationCurve(plot.spec));
  const isDuration = canSwitch && isDurationCurve;

  const download = () => {
    if (data.status !== "ready") return;
    const lines = readable.map(valuesOf);
    const curves = isDuration ? durationCurves(lines, axis.weights) : null;
    downloadCsv(
      readable.length === 1
        ? readable[0].label.replace(" · ", "-")
        : `${readable[0]?.pick.attribute ?? "series"}-picked`,
      curves
        ? { header: "Hours", values: curves.x }
        : { header: "Time", values: axis.times.map(timeIso) },
      readable.map((info, index) => ({
        header: `${info.label} [${info.unit}]`,
        values: (curves?.values ?? lines)[index],
      })),
    );
  };

  const actions = (
    <>
      <ShapeSwitch shape={shape} onChange={setShape} />
      <IconButton label="Download CSV" onClick={download}>
        <LuDownload size={13} />
      </IconButton>
      <IconButton label="Clear the picked series" onClick={() => setPicked([])}>
        <LuX size={13} />
      </IconButton>
    </>
  );

  let body: ReactNode;
  if (readable.length === 0)
    body = (
      <ChartEmpty
        title={`${picked[0]?.attribute ?? "This"} is a result`}
        detail="Switch to Inspect to see it, or pick an input series."
      />
    );
  else if (data.status === "error")
    body = <ChartEmpty title="The series couldn't be read" detail={data.error} />;
  else if (data.status === "loading") body = <ChartLoading />;
  else if (shape === "table")
    body = (
      <SeriesTable
        times={axis.times}
        columns={readable.map((info) => ({
          label: info.label,
          unit: info.unit,
          color: info.color,
          values: valuesOf(info),
        }))}
      />
    );
  else
    body = plots.map(({ unit, group, many, spec }) => {
      const shown = isDuration ? asDurationCurve(spec) : spec;
      return (
        <div key={unit} className={data.refreshing ? "opacity-60 transition-opacity" : ""}>
          {(units.length > 1 || many) && (
            <div className="text-surface-400 px-3 pt-2 text-[11px]">
              {units.length > 1 && <span className="text-surface-200">{unit}</span>}
              {units.length > 1 && many && " · "}
              {many &&
                `Distribution of ${group.length} series: median line, P25–P75 band (darker) and min–max band (lighter). Unpick series, or clear them with ×, to get back to one line each.`}
            </div>
          )}
          <DurationNote spec={shown} />
          <SpecChart spec={shown} height={units.length > 1 ? 170 : 220} group="level-picked" />
        </div>
      );
    });

  return (
    <DrawerFrame
      mode="attributes"
      statisticsOn={statisticsOn}
      controls={
        <>
          {controls}
          {canSwitch && <DurationSwitch />}
        </>
      }
      actions={actions}
      fill={shape === "table"}
    >
      {chips.length > 0 && (
        <div className="flex shrink-0 flex-wrap gap-1.5 px-3 pt-2">
          {chips.map((info) => (
            <span
              key={`${info.pick.entity}\n${info.pick.attribute}\n${info.pick.bus}`}
              className="border-surface-600 bg-surface-800 text-surface-200 flex max-w-full items-center gap-1.5 rounded-full border py-0.5 pr-0.5 pl-2 text-[11px]"
            >
              <span
                className="h-2 w-2 shrink-0 rounded-sm"
                style={{ backgroundColor: info.color }}
              />
              <span className="min-w-0 truncate">
                <span className="font-medium">{info.pick.attribute}</span> ·{" "}
                <span className="font-mono">{info.pick.entity}</span>
              </span>
              <span className="text-surface-400 shrink-0">{info.unit}</span>
              <button
                type="button"
                aria-label={`Remove ${info.label}`}
                title="Remove"
                onClick={() => toggle(info.pick)}
                className="text-surface-400 hover:bg-surface-700 hover:text-surface-100 focus-visible:ring-accent-500 grid h-5 w-5 shrink-0 place-items-center rounded-full outline-none focus-visible:ring-1"
              >
                <LuX size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
      {body}
    </DrawerFrame>
  );
}
