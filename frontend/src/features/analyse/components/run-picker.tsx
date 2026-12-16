// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Menu } from "@base-ui/react/menu";
import { Tooltip } from "@base-ui/react/tooltip";
import { LuCheck, LuChevronDown, LuChevronRight, LuLock, LuLockOpen } from "react-icons/lu";
import { refText, useRuns } from "../lib/use-runs";
import {
  formatRunDate,
  isLatestRef,
  latestRef,
  latestRun,
  newerRun,
  resolveRun,
  runName,
  runShortName,
} from "../lib/run-refs";
import type { Run } from "../lib/run-source";
import { AggregationMark } from "./aggregation-mark";
import { ElementTooltipPopup } from "./element-icon-button";

const itemClassName =
  "flex cursor-pointer items-center gap-2 px-3 py-1.5 outline-none data-[highlighted]:bg-accent-600 data-[highlighted]:text-white data-[disabled]:cursor-default data-[disabled]:opacity-50 data-[disabled]:data-[highlighted]:bg-transparent";

interface Scenario {
  name: string;
  label: string;
}

function scenariosOf(runs: Run[]): Scenario[] {
  const seen = new Map<string, Scenario>();
  for (const run of runs) seen.set(run.scenario, { name: run.scenario, label: run.scenarioLabel });
  return [...seen.values()];
}

function runDetail(run: Run): string {
  const date = formatRunDate(run.finishedAt);
  return date ? `${runName(run)} · ${date}` : runName(run);
}

function ScenarioRow({
  scenario,
  runs,
  value,
  onPick,
}: {
  scenario: Scenario;
  runs: Run[];
  value: string | null | undefined;
  onPick: (ref: string) => void;
}) {
  const own = runs.filter((run) => run.scenario === scenario.name);
  const latest = latestRun(runs, scenario.name);
  if (!latest)
    return (
      <Menu.Item disabled className={itemClassName}>
        <span className="min-w-0 flex-1 truncate">{scenario.label}</span>
        <span className="text-[11px] opacity-70">no run yet</span>
      </Menu.Item>
    );
  return (
    <Menu.SubmenuRoot>
      <Menu.SubmenuTrigger className={itemClassName}>
        <span className="min-w-0 flex-1 truncate">{scenario.label}</span>
        <span className="text-[11px] opacity-70">{runDetail(latest)}</span>
        <LuChevronRight size={12} aria-hidden />
      </Menu.SubmenuTrigger>
      <Menu.Portal>
        <Menu.Positioner className="z-50 outline-none" sideOffset={4}>
          <Menu.Popup className="border-surface-600 bg-surface-800 text-surface-100 max-h-72 min-w-52 overflow-y-auto rounded-md border py-1 text-[12px] shadow-2xl shadow-black/50 outline-none">
            <Menu.Item onClick={() => onPick(latestRef(scenario.name))} className={itemClassName}>
              <span className="min-w-0 flex-1">Latest (now {runShortName(latest)})</span>
              {value === latestRef(scenario.name) && <LuCheck size={12} aria-hidden />}
            </Menu.Item>
            <Menu.Separator className="bg-surface-600 my-1 h-px" />
            {own.toReversed().map((run) => (
              <Menu.Item
                key={run.id}
                disabled={run.running}
                onClick={() => onPick(run.id)}
                className={itemClassName}
              >
                <span className="min-w-0 flex-1 truncate">{runShortName(run)}</span>
                <span className="text-[11px] opacity-70">
                  {run.running ? "running…" : (formatRunDate(run.finishedAt) ?? "")}
                </span>
                {value === run.id && <LuCheck size={12} aria-hidden />}
              </Menu.Item>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.SubmenuRoot>
  );
}

/** The one picker menu, at every level. `value` is the level's own setting; `undefined` is inherited. */
export function RunPickerMenu({
  label,
  field,
  value,
  inherited,
  inheritsFrom,
  onChange,
}: {
  label: string;
  field: "result" | "comparison";
  value: string | null | undefined;
  /** What the level above gives, shown on the "Same as" row; absent at the dashboard. */
  inherited?: string | null;
  inheritsFrom?: "dashboard" | "tab";
  onChange: (value: string | null | undefined) => void;
}) {
  const runs = useRuns();
  const effective = value === undefined ? (inherited ?? null) : value;
  const isInherited = value === undefined && inheritsFrom !== undefined;
  const scenarios = scenariosOf(runs);
  const selected = isInherited ? null : resolveRun(runs, effective);
  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label={`${label}: ${refText(runs, effective)}`}
        className={`bg-surface-800 hover:bg-surface-700 focus-visible:border-accent-500 flex h-6 max-w-44 items-center gap-1 rounded border px-1.5 text-[11px] font-medium outline-none ${
          isInherited
            ? "border-surface-600 text-surface-400"
            : "border-accent-500/60 text-accent-300"
        }`}
      >
        <span className="truncate">{refText(runs, effective)}</span>
        <LuChevronDown size={11} className="shrink-0" aria-hidden />
      </Menu.Trigger>
      {selected && <AggregationMark result={selected.id} labelled={!inheritsFrom} />}
      <Menu.Portal>
        <Menu.Positioner className="z-50 outline-none" sideOffset={4} align="start">
          <Menu.Popup className="border-surface-600 bg-surface-800 text-surface-100 min-w-56 rounded-md border py-1 text-[12px] shadow-2xl shadow-black/50 outline-none">
            {inheritsFrom && (
              <>
                <Menu.Item onClick={() => onChange(undefined)} className={itemClassName}>
                  <span className="min-w-0 flex-1 truncate">Same as {inheritsFrom}</span>
                  <span className="text-[11px] opacity-70">{refText(runs, inherited ?? null)}</span>
                  {value === undefined && <LuCheck size={12} aria-hidden />}
                </Menu.Item>
                <Menu.Separator className="bg-surface-600 my-1 h-px" />
              </>
            )}
            {field === "comparison" && (
              <Menu.Item onClick={() => onChange(null)} className={itemClassName}>
                <span className="min-w-0 flex-1">No comparison</span>
                {value === null && <LuCheck size={12} aria-hidden />}
              </Menu.Item>
            )}
            <div className="text-surface-400 px-3 pt-1.5 pb-1 text-[10px] font-medium tracking-wide uppercase">
              Scenarios
            </div>
            {scenarios.map((scenario) => (
              <ScenarioRow
                key={scenario.name}
                scenario={scenario}
                runs={runs}
                value={value}
                onPick={onChange}
              />
            ))}
            {scenarios.length === 0 && (
              <div className="text-surface-400 px-3 py-1.5 text-[11px]">No runs yet</div>
            )}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

/** Follows the latest run of a scenario, or locks to the run it is on; a dot says a newer run exists. */
export function RunLockButton({
  field,
  effective,
  onChange,
}: {
  field: "result" | "comparison";
  effective: string | null;
  onChange: (value: string) => void;
}) {
  const runs = useRuns();
  const current = resolveRun(runs, effective);
  if (effective === null || !current) return null;
  const isFollowing = isLatestRef(effective);
  const newer = newerRun(runs, effective);
  const text = isFollowing
    ? `Follows the latest ${current.scenarioLabel} run, now ${runName(current)}. Lock to keep ${runName(current)}`
    : newer
      ? `Locked to ${runName(current)}, ${runName(newer)} is newer. Unlock to follow the latest ${current.scenarioLabel} run`
      : `Locked to ${runName(current)}. Unlock to follow the latest ${current.scenarioLabel} run`;
  const Icon = isFollowing ? LuLockOpen : LuLock;
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        render={
          <button
            type="button"
            aria-label={text}
            aria-pressed={!isFollowing}
            data-field={field}
            onClick={() => onChange(isFollowing ? current.id : latestRef(current.scenario))}
            className={`relative flex h-6 w-6 shrink-0 items-center justify-center rounded outline-none ${
              isFollowing
                ? "text-surface-400 hover:bg-surface-700 hover:text-surface-50"
                : "text-accent-300 hover:bg-surface-700"
            }`}
          />
        }
      >
        <Icon size={12} />
        {newer && (
          <span
            aria-hidden
            className="bg-warn-500 absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full"
          />
        )}
      </Tooltip.Trigger>
      <ElementTooltipPopup label={text} />
    </Tooltip.Root>
  );
}

/** A picker with its lock button. */
export function RunPicker(props: {
  label: string;
  field: "result" | "comparison";
  value: string | null | undefined;
  inherited?: string | null;
  inheritsFrom?: "dashboard" | "tab";
  onChange: (value: string | null | undefined) => void;
}) {
  const effective = props.value === undefined ? (props.inherited ?? null) : props.value;
  return (
    <span className="flex items-center gap-0.5">
      <RunPickerMenu {...props} />
      <RunLockButton field={props.field} effective={effective} onChange={props.onChange} />
    </span>
  );
}
