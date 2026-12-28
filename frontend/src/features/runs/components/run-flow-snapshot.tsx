// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect } from "react";
import {
  useReactFlow,
  useStore,
  Background,
  BackgroundVariant,
  ReactFlow,
  type Edge,
  type NodeTypes,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { StepSelections } from "../../../utils/playbookTypes";
import type { PlaybookStep } from "../../playbook-config/steps";
import { RunFlowNode, type RunFlowNodeStatus, type RunFlowNodeType } from "./run-flow-node";

// Wide enough that a node (14rem) never touches its neighbour.
const nodeSpacing = 300;
// Defined here, not in the component: React Flow warns when `nodeTypes` changes between renders.
const nodeTypes: NodeTypes = { "run-step": RunFlowNode };

const fitOptions = { padding: 0.25, maxZoom: 1 };

function FitOnResize() {
  const { fitView } = useReactFlow();
  const width = useStore((state) => state.width);
  const height = useStore((state) => state.height);
  useEffect(() => {
    if (width && height) void fitView(fitOptions);
  }, [width, height, fitView]);
  return null;
}

type RunFlowSnapshotProps = {
  /** What the playbook does; empty when it does not say. */
  description: string;
  /** The steps shown, in step order. */
  steps: PlaybookStep[];
  selections: StepSelections | null | undefined;
  /** The state of a step that `stepStatuses` does not name. */
  status: RunFlowNodeStatus;
  /** The state of each step by its name, once the run's steps are loaded. */
  stepStatuses?: Record<string, RunFlowNodeStatus>;
  /** How many issues each step of a draft has, by step id; a step without issues has none. */
  issueCounts?: Map<string, number>;
  /** The step whose settings are open. */
  selectedStepName: string | null;
  onSelectStep: (stepName: string) => void;
};

// A read-only picture of a run: its blocks in order. "Planned" before the run starts,
// "Executed" after. Clicking a block opens its settings.
export function RunFlowSnapshot({
  description,
  steps,
  selections,
  status,
  stepStatuses,
  issueCounts,
  selectedStepName,
  onSelectStep,
}: RunFlowSnapshotProps) {
  const isPlanned = status === "planned";

  const nodes: RunFlowNodeType[] = steps.map((step, index) => ({
    id: step.id,
    type: "run-step",
    position: { x: index * nodeSpacing, y: 40 },
    selected: step.id === selectedStepName,
    data: {
      title: step.id,
      selection: selections?.[step.id],
      category: step.block ?? "Nested playbook",
      subtitle: step.summary ?? "",
      status: stepStatuses?.[step.id] ?? status,
      issueCount: issueCounts?.get(step.id) ?? 0,
    },
  }));
  const edges: Edge[] = steps.slice(1).map((step, index) => ({
    id: `${steps[index].id}->${step.id}`,
    source: steps[index].id,
    target: step.id,
  }));

  return (
    <div className="border-surface-600 flex h-full w-full flex-col border-b">
      <div className="shrink-0 px-3 py-2">
        <h2 className="text-surface-400 text-[11px] font-semibold tracking-wide uppercase">
          {isPlanned ? "Planned Flow" : "Executed Flow"}
        </h2>
        {description === "" ? null : (
          <p className="text-surface-300 mb-1 text-[12px]">{description}</p>
        )}
        <p className="text-surface-500 text-[11px]">
          {isPlanned
            ? "Click a block to configure its settings for this run."
            : "Click a block to view its settings for this run."}
        </p>
      </div>
      <div className="min-h-0 flex-1">
        {steps.length === 0 ? (
          <div className="text-surface-400 flex h-full items-center justify-center text-[12px]">
            No block will run with these settings.
          </div>
        ) : (
          <ReactFlow
            // A new set of blocks is fitted to the view again.
            key={steps.map((step) => step.id).join("|")}
            edges={edges}
            fitView
            fitViewOptions={fitOptions}
            nodes={nodes}
            nodesConnectable={false}
            nodesDraggable={false}
            nodeTypes={nodeTypes}
            onNodeClick={(_, node) => onSelectStep(node.id)}
            proOptions={{ hideAttribution: true }}
          >
            <FitOnResize />
            <Background
              color="var(--color-surface-700)"
              gap={24}
              variant={BackgroundVariant.Lines}
            />
          </ReactFlow>
        )}
      </div>
    </div>
  );
}
