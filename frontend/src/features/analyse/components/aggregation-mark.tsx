// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useId } from "react";
import { Tooltip } from "@base-ui/react/tooltip";
import { LuCombine } from "react-icons/lu";
import { plainText, withInlineCode } from "../../../components/inline-code";
import { aggregationText } from "../../project/lib/solve-aggregation";
import { useProjectStore } from "../../project/store/project-store";

export function AggregationMark({
  result,
  labelled = false,
}: {
  result: string;
  labelled?: boolean;
}) {
  const descriptionId = useId();
  const aggregation = useProjectStore(
    (s) => s.record?.info.revisions.find((revision) => revision.name === result)?.aggregation,
  );
  if (!aggregation) return null;
  const text = aggregationText(aggregation);
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        closeOnClick={false}
        render={
          <span
            role="note"
            tabIndex={0}
            aria-label="Aggregated result"
            aria-describedby={descriptionId}
            className={`border-warn-500/50 bg-warn-500/10 text-warn-500 focus-visible:ring-accent-500 flex h-6 shrink-0 cursor-help items-center gap-1 rounded border text-[11px] font-medium outline-none focus-visible:ring-1 ${
              labelled ? "px-1.5" : "w-6 justify-center"
            }`}
          />
        }
      >
        <LuCombine size={12} aria-hidden />
        {labelled && <span>Aggregated</span>}
        <span className="sr-only" id={descriptionId}>
          {plainText(text)}
        </span>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner className="z-50" sideOffset={6}>
          <Tooltip.Popup className="border-surface-600 bg-surface-950 text-surface-100 grid max-w-80 gap-1.5 rounded border px-2.5 py-2 text-[11px] leading-snug font-normal break-words shadow-lg">
            {text.split("\n\n").map((paragraph, index) => (
              <p key={index} className="[&_code]:bg-surface-800 [&_code]:rounded [&_code]:px-1">
                {withInlineCode(paragraph)}
              </p>
            ))}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
