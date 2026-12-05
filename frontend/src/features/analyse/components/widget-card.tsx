// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { LuBookmarkPlus, LuPencilLine } from "react-icons/lu";
import type { FilterDimension } from "../lib/inspect-filters";
import {
  useScrollIntoViewWhen,
  useWidgetDataDrawer,
  useWidgetItem,
} from "../lib/widget-set-context";
import { itemHeight } from "../lib/dashboard-layout";
import { useProjectStore } from "../../project/store/project-store";
import { showToast } from "../../../utils/toasts";
import type { WidgetData } from "../lib/widget-data";
import { compareWidgetData, useComparison } from "../lib/result-comparison";
import { FilterNote } from "./filter-note";
import { WidgetDataButton, type WidgetDataSource } from "./widget-data-drawer";
import { WidgetIconButton } from "./widget-icon-button";
import { WidgetBody } from "../../../components/widget-states";
import type { LoadState } from "../lib/use-result-data";

const SIZE_CLASS_NAMES = { compact: "h-44", regular: "h-[26rem]", tall: "h-[34rem]" };

// Card holding one widget of a dashboard; its cell on the grid sets its width.
// `filteredBy` lists the shared filters the widget applies to its data, and
// `data` is the table behind it, for the data drawer. `sidePanel` sits left
// of the content, for the custom widget's editor; `size` is the card height.
//
// When the page compares results, a built-in widget renders twice (see
// ComparedPresetWidget): the selected result's copy draws the card with two
// panels, and the compared copy renders only its body, into the right one.
export function WidgetCard({
  title,
  subtitle,
  action,
  filteredBy = [],
  data,
  dataSource,
  sidePanel,
  size = "regular",
  loadState,
  children,
}: {
  title: string;
  subtitle: string;
  action?: ReactNode;
  filteredBy?: FilterDimension[];
  data: WidgetData;
  /** Where `data` comes from, for the data drawer's header and Query tab. */
  dataSource?: Omit<WidgetDataSource, "filteredBy">;
  sidePanel?: ReactNode;
  size?: keyof typeof SIZE_CLASS_NAMES;
  /** For widgets that query: their body shows loading, errors and refreshing for them. */
  loadState?: LoadState;
  children: ReactNode;
}) {
  const widgetItem = useWidgetItem();
  const isEditingLayout = useProjectStore((s) => s.isEditingLayout);
  const saveToMyWidgets = useProjectStore((s) => s.saveToMyWidgets);
  const hasFixedHeight = widgetItem !== null && itemHeight(widgetItem.item) !== null && !sidePanel;
  const isDataOpen = useWidgetDataDrawer()?.isOpen ?? false;
  const ref = useRef<HTMLElement>(null);
  useScrollIntoViewWhen(ref, isDataOpen);
  const comparison = useComparison();
  const isComparisonCopy = comparison?.role === "comparison";

  // The compared copy hands its table to the card, once per change of content.
  const dataKey = isComparisonCopy ? JSON.stringify(data) : "";
  const dataRef = useRef(data);
  dataRef.current = data;
  const setComparisonData = comparison?.setComparisonData;
  useEffect(() => {
    if (isComparisonCopy) setComparisonData?.(dataRef.current);
  }, [isComparisonCopy, setComparisonData, dataKey]);

  const shownData = useMemo(
    () =>
      comparison?.role === "primary" && comparison.comparisonData
        ? compareWidgetData(
            data,
            comparison.comparisonData,
            comparison.primaryName,
            comparison.comparisonName,
          )
        : data,
    [comparison, data],
  );

  const body = <WidgetBody state={loadState}>{children}</WidgetBody>;
  if (isComparisonCopy) return comparison.slot ? createPortal(body, comparison.slot) : null;
  const isCompared = comparison?.role === "primary";
  const shownTitle =
    isCompared && title.endsWith(`: ${comparison.primaryName}`)
      ? `${title} vs ${comparison.comparisonName}`
      : title;
  const saveWidget = () => {
    if (!widgetItem) return;
    const saved = saveToMyWidgets(widgetItem.item, widgetItem.title ?? title);
    if (saved) showToast({ title: `Saved “${saved.title}” to My widgets` });
  };

  return (
    <section
      ref={ref}
      data-editing={sidePanel ? "" : undefined}
      className={`bg-surface-900 flex w-full flex-col border p-4 ${hasFixedHeight ? "h-full min-h-0" : `shrink-0 ${SIZE_CLASS_NAMES[size]}`} ${isDataOpen ? "border-accent-500" : "border-surface-700"}`}
    >
      <div className="border-surface-700 flex shrink-0 items-start justify-between gap-3 border-b pb-2">
        <div className="flex min-w-0 items-start gap-1.5">
          <div className="min-w-0">
            <div className="text-surface-100 truncate text-[12px] font-medium">{shownTitle}</div>
            <div className="text-surface-400 truncate text-[11px]">{subtitle}</div>
          </div>
        </div>
        {!isEditingLayout && (
          <div className="flex shrink-0 items-center gap-2">
            <FilterNote filteredBy={filteredBy} />
            {action}
            {widgetItem?.onEditCopy && (
              <WidgetIconButton
                icon={LuPencilLine}
                label="Edit a copy"
                ariaLabel={`Edit a copy of ${title}`}
                onClick={widgetItem.onEditCopy}
              />
            )}
            <WidgetDataButton
              title={shownTitle}
              data={shownData}
              source={dataSource ? { ...dataSource, filteredBy } : null}
            />
            {widgetItem && (
              <WidgetIconButton
                icon={LuBookmarkPlus}
                label="Save to My widgets"
                ariaLabel={`Save ${title} to My widgets`}
                onClick={saveWidget}
              />
            )}
          </div>
        )}
      </div>
      <div className="flex min-h-0 flex-1">
        {sidePanel}
        {isCompared ? (
          <div className="grid min-w-0 flex-1 grid-cols-2 gap-4 pt-2">
            <div className="flex min-h-0 min-w-0 flex-col">
              <div className="text-surface-300 mb-1 truncate text-[11px] font-medium">
                {comparison.primaryName}
              </div>
              <div className="relative min-h-0 flex-1">{body}</div>
            </div>
            <div className="flex min-h-0 min-w-0 flex-col">
              <div className="text-surface-300 mb-1 truncate text-[11px] font-medium">
                {comparison.comparisonName}
              </div>
              <div ref={comparison.setSlot} className="relative min-h-0 flex-1" />
            </div>
          </div>
        ) : (
          <div className="relative min-w-0 flex-1">{body}</div>
        )}
      </div>
    </section>
  );
}
