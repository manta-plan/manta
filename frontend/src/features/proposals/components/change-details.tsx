// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ReactNode } from "react";
import type { JsonObject } from "../../../utils/playbookFormTypes";
import { shownRunText, valueText, visibleText } from "../text";
import type { ProposedChange, ProposedDashboard, ProposedRun } from "../types";

const headingClassName = "text-surface-50 text-[12px] font-semibold wrap-anywhere";
const valueClassName = "text-surface-50 min-w-0 whitespace-pre-wrap wrap-anywhere";

export function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="grid gap-x-3 sm:grid-cols-[9rem_minmax(0,1fr)]">
      <dt className="text-surface-400 wrap-anywhere">{visibleText(name)}</dt>
      <dd className={valueClassName}>{children}</dd>
    </div>
  );
}

function Values({ values }: { values: JsonObject }) {
  return (
    <dl className="mt-1 space-y-1">
      {Object.entries(values).map(([name, value]) => (
        <Fact key={name} name={name}>
          <code className="font-mono text-[11px] [font-variant-ligatures:none]">
            {valueText(value)}
          </code>
        </Fact>
      ))}
    </dl>
  );
}

function NoneSet() {
  return <p className="text-surface-300 mt-1">None set, so the defaults of the playbook apply.</p>;
}

function RunChange({ change }: { change: ProposedRun }) {
  const steps = Object.entries(change.settings);

  return (
    <>
      <dl className="space-y-1">
        <Fact name="Playbook">
          {visibleText(change.playbook_name)}{" "}
          <span className="text-surface-300">({visibleText(change.playbook_id)})</span>
        </Fact>
        <Fact name="Data record">{visibleText(change.store)}</Fact>
        <Fact name="Scenario">
          {change.scenario === null ? "None" : visibleText(change.scenario)}
        </Fact>
        <Fact name="Revision">
          <code className="font-mono text-[11px]">{visibleText(change.revision_uuid)}</code>
        </Fact>
      </dl>
      <section>
        <h3 className={headingClassName}>Inputs</h3>
        {Object.keys(change.inputs).length === 0 ? <NoneSet /> : <Values values={change.inputs} />}
      </section>
      <section>
        <h3 className={headingClassName}>Settings</h3>
        {steps.length === 0 ? (
          <NoneSet />
        ) : (
          steps.map(([step, settings]) => (
            <section key={step} className="border-surface-600 mt-2 border-l-2 pl-3">
              <h4 className="text-surface-100 font-medium wrap-anywhere">
                Step {visibleText(step)}
              </h4>
              {Object.keys(settings).length === 0 ? <NoneSet /> : <Values values={settings} />}
            </section>
          ))
        )}
      </section>
    </>
  );
}

function DashboardChange({ change }: { change: ProposedDashboard }) {
  return (
    <>
      <dl className="space-y-1">
        <Fact name="Name">{visibleText(change.name)}</Fact>
        <Fact name="Shows">{shownRunText(change.result)}</Fact>
      </dl>
      <section>
        <h3 className={headingClassName}>Tabs</h3>
        {change.tabs.length === 0 && <p className="text-surface-300 mt-1">None.</p>}
        {change.tabs.map((tab, index) => (
          // A proposal never changes, so the position is a stable key.
          <section key={index} className="border-surface-600 mt-2 border-l-2 pl-3">
            <h4 className="text-surface-100 font-medium wrap-anywhere whitespace-pre-wrap">
              {visibleText(tab.label)}
            </h4>
            {tab.elements.length === 0 ? (
              <p className="text-surface-300 mt-1">No elements.</p>
            ) : (
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {tab.elements.map((element, position) => (
                  <li key={position} className={valueClassName}>
                    {visibleText(element.title)}{" "}
                    <span className="text-surface-300">({visibleText(element.id)})</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </section>
    </>
  );
}

/** The whole of a proposed change, as plain text. */
export function ChangeDetails({ change }: { change: ProposedChange }) {
  return change.kind === "start_run" ? (
    <RunChange change={change} />
  ) : (
    <DashboardChange change={change} />
  );
}
