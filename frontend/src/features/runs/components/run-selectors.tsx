// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, type ReactNode } from "react";
import { FormSelect } from "../../../components/form-select";
import type { Revision } from "../../project/lib/record-server/types";
import { useRunsStore } from "../store/runs-store";

const labelClassName = "text-surface-400 text-[11px] font-medium";

type RunSelectProps = {
  value: string | null;
  onValueChange: (value: string) => void;
  autoFocus?: boolean;
  disabled?: boolean;
  /** Shown while `value` is null. */
  placeholder?: string;
  /** Notes under the field. */
  children?: ReactNode;
};

/** The field that picks the scenario a new run or a draft starts from, by the scenario's name. */
export function ScenarioSelect({
  scenarios,
  children,
  ...select
}: RunSelectProps & { scenarios: Revision[] }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className={labelClassName}>Scenario</span>
      <FormSelect
        {...select}
        ariaLabel="Scenario"
        options={scenarios.map((scenario) => ({ label: scenario.label, value: scenario.name }))}
      />
      {children}
    </div>
  );
}

/**
 * The field that picks the playbook of a new run or a draft, by the playbook's id. It loads the
 * library's playbooks, and offers to try again when they could not be loaded.
 */
export function PlaybookSelect({
  placeholder = "Select a playbook",
  children,
  ...select
}: RunSelectProps) {
  const playbooks = useRunsStore((s) => s.playbooks);
  const playbooksStatus = useRunsStore((s) => s.playbooksStatus);
  const playbooksError = useRunsStore((s) => s.playbooksError);
  const loadPlaybooks = useRunsStore((s) => s.loadPlaybooks);

  useEffect(() => {
    void loadPlaybooks();
  }, [loadPlaybooks]);

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className={labelClassName}>Playbook</span>
      {playbooksStatus === "loading" || playbooksStatus === "idle" ? (
        <div className="border-surface-600 bg-surface-900 text-surface-400 flex h-8 items-center rounded border px-2 text-[13px]">
          Loading playbooks...
        </div>
      ) : playbooksStatus === "error" ? (
        <div
          className="border-danger-500/40 bg-danger-500/10 text-danger-400 rounded border px-2 py-1.5 text-[12px]"
          role="alert"
        >
          {playbooksError}{" "}
          <button
            className="underline outline-none"
            onClick={() => void loadPlaybooks()}
            type="button"
          >
            Retry
          </button>
        </div>
      ) : (
        <FormSelect
          {...select}
          ariaLabel="Playbook"
          options={playbooks.map((item) => ({ label: item.name, value: item.id }))}
          placeholder={placeholder}
        />
      )}
      {children}
    </div>
  );
}
