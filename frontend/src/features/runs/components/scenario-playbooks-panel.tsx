// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useId, useState } from "react";
import { Tooltip } from "@base-ui/react/tooltip";
import {
  LuChevronDown,
  LuChevronRight,
  LuGitCommitVertical,
  LuLayers,
  LuWorkflow,
} from "react-icons/lu";
import { SidebarEmptyState } from "../../project/components/sidebar-empty-state";
import { useProjectStore } from "../../project/store/project-store";
import { useRunsStore } from "../store/runs-store";
import { listRecordScenarios } from "../list-record-scenarios";
import { useOpenNewRun } from "../use-open-new-run";
import type { PlaybookSummary } from "../../../utils/playbookTypes";

/** One playbook of a scenario, by its name, with its description, if any, on hover and focus. */
export function PlaybookButton({
  playbook,
  isSelected,
  onClick,
}: {
  playbook: PlaybookSummary;
  isSelected: boolean;
  onClick: () => void;
}) {
  const descriptionId = useId();
  const buttonProps = {
    "aria-pressed": isSelected,
    className: `focus-visible:bg-surface-700/60 flex h-[24px] w-full items-center gap-1.5 pr-2 pl-9 text-left text-[11px] outline-none ${
      isSelected ? "bg-accent-600/25 text-surface-100" : "text-surface-400 hover:bg-surface-700/40"
    }`,
    onClick,
    type: "button" as const,
  };
  const label = (
    <>
      <LuWorkflow className="text-accent-400 shrink-0" size={11} aria-hidden="true" />
      <span className="text-surface-200 truncate">{playbook.name}</span>
    </>
  );

  if (playbook.description === "") {
    return <button {...buttonProps}>{label}</button>;
  }

  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={<button aria-describedby={descriptionId} {...buttonProps} />}>
        {label}
        <span className="sr-only" id={descriptionId}>
          {playbook.description}
        </span>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner side="right" sideOffset={8}>
          <Tooltip.Popup className="border-surface-600 bg-surface-950 text-surface-100 max-w-72 rounded border px-2 py-1.5 text-[11px] leading-snug shadow-lg">
            {playbook.description}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

// The bottom panel of the Run tab: each scenario of the record, with the playbooks it can run.
// Picking one opens the New Run panel with both chosen.
export function ScenarioPlaybooksPanel() {
  const record = useProjectStore((s) => s.record);
  const playbooks = useRunsStore((s) => s.playbooks);
  const playbooksStatus = useRunsStore((s) => s.playbooksStatus);
  const playbooksError = useRunsStore((s) => s.playbooksError);
  const loadPlaybooks = useRunsStore((s) => s.loadPlaybooks);
  const selectedScenario = useRunsStore((s) => s.selectedScenario);
  const selectedPlaybook = useRunsStore((s) => s.selectedPlaybook);
  const isNewRunDrawerOpen = useProjectStore((s) => s.isNewRunDrawerOpen);
  const openNewRun = useOpenNewRun();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  useEffect(() => {
    void loadPlaybooks();
  }, [loadPlaybooks]);

  if (!record) {
    return null;
  }

  const scenarios = listRecordScenarios(record.info.revisions);

  if (scenarios.length === 0) {
    return <SidebarEmptyState icon={LuLayers} text="This record has no scenarios" />;
  }

  const toggle = (name: string) =>
    setExpanded((current) => {
      const next = new Set(current);

      if (next.has(name)) {
        next.delete(name);
      } else {
        next.add(name);
      }

      return next;
    });

  return (
    <div className="h-full overflow-y-auto py-1">
      {scenarios.map((scenario) => {
        const isExpanded = expanded.has(scenario.name);

        return (
          <div key={scenario.name}>
            <div className="text-surface-200 hover:bg-surface-700/60 flex h-[26px] items-center gap-1.5 px-2 text-[12px]">
              <button
                aria-expanded={isExpanded}
                aria-label={`${isExpanded ? "Hide" : "Show"} playbooks of ${scenario.label}`}
                className="text-surface-400 hover:text-surface-100 flex shrink-0 items-center outline-none"
                onClick={() => toggle(scenario.name)}
                type="button"
              >
                {isExpanded ? (
                  <LuChevronDown size={12} aria-hidden="true" />
                ) : (
                  <LuChevronRight size={12} aria-hidden="true" />
                )}
              </button>
              <LuGitCommitVertical
                className="text-accent-400 shrink-0"
                size={13}
                aria-hidden="true"
              />
              <span className="truncate">{scenario.label}</span>
              <span className="text-surface-400 ml-auto shrink-0 text-[11px]">
                {playbooksStatus === "ready" ? `${playbooks.length} playbooks` : ""}
              </span>
            </div>
            {isExpanded ? (
              playbooksStatus === "loading" || playbooksStatus === "idle" ? (
                <div className="text-surface-400 py-0.5 pr-2 pl-9 text-[11px]">
                  Loading playbooks...
                </div>
              ) : playbooksStatus === "error" ? (
                <div className="text-danger-400 py-0.5 pr-2 pl-9 text-[11px]" role="alert">
                  {playbooksError}{" "}
                  <button
                    className="text-accent-400 underline outline-none"
                    onClick={() => void loadPlaybooks()}
                    type="button"
                  >
                    Retry
                  </button>
                </div>
              ) : playbooks.length === 0 ? (
                <div className="text-surface-400 py-0.5 pr-2 pl-9 text-[11px]">
                  No compatible playbooks yet
                </div>
              ) : (
                playbooks.map((playbook) => {
                  const isSelected =
                    isNewRunDrawerOpen &&
                    selectedScenario === scenario.name &&
                    selectedPlaybook === playbook.id;

                  return (
                    <PlaybookButton
                      isSelected={isSelected}
                      key={playbook.id}
                      onClick={() => openNewRun({ scenario: scenario.name, playbook: playbook.id })}
                      playbook={playbook}
                    />
                  );
                })
              )
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
