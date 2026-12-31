// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useRef, type ReactNode } from "react";
import { LuBookmarkPlus, LuPencilLine } from "react-icons/lu";
import { MapProvider } from "react-map-gl/maplibre";
import type { FilterDimension } from "../lib/inspect-filters";
import {
  useScrollIntoViewWhen,
  useElementDataDrawer,
  useElementItem,
} from "../lib/element-set-context";
import { itemHeight } from "../lib/dashboard-layout";
import { useProjectStore } from "../../project/store/project-store";
import { showToast } from "../../../utils/toasts";
import { dataFileName, type ElementData } from "../lib/element-data";
import { FigureContext, useFigures } from "../../project/lib/figure";
import { ElementRunPickers } from "./dashboard-runs";
import { FilterNote } from "./filter-note";
import { ElementDataButton, type ElementDataSource } from "./element-data-drawer";
import { DownloadImageButton } from "./download-image-button";
import { ElementIconButton } from "./element-icon-button";
import { ElementBody } from "../../../components/element-states";
import type { LoadState } from "../lib/use-result-data";

const SIZE_CLASS_NAMES = { compact: "h-44", regular: "h-[26rem]", tall: "h-[34rem]" };

// Card holding one element of a dashboard; its cell on the grid sets its width.
// `filteredBy` lists the shared filters the element applies to its data, and
// `data` is the table behind it, for the data drawer (null while it loads). `sidePanel` sits left
// of the content, for the custom element's editor; `size` is the card height.
export function ElementCard({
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
  data: ElementData | null;
  /** Where `data` comes from, for the data drawer's header and Query tab. */
  dataSource?: Omit<ElementDataSource, "filteredBy">;
  sidePanel?: ReactNode;
  size?: keyof typeof SIZE_CLASS_NAMES;
  /** For elements that query: their body shows loading, errors and refreshing for them. */
  loadState?: LoadState;
  children: ReactNode;
}) {
  const elementItem = useElementItem();
  const isEditingLayout = useProjectStore((s) => s.isEditingLayout);
  const saveToMyElements = useProjectStore((s) => s.saveToMyElements);
  const hasFixedHeight =
    elementItem !== null && itemHeight(elementItem.item) !== null && !sidePanel;
  const isDataOpen = useElementDataDrawer()?.isOpen ?? false;
  const ref = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const { figures, register } = useFigures();
  useScrollIntoViewWhen(ref, isDataOpen);
  const saveElement = () => {
    if (!elementItem) return;
    const saved = saveToMyElements(elementItem.item, elementItem.title ?? title);
    if (saved) showToast({ title: `Saved “${saved.title}” to My elements` });
  };

  return (
    <MapProvider>
      <section
        ref={ref}
        data-editing={sidePanel ? "" : undefined}
        className={`bg-surface-900 flex w-full flex-col border p-4 ${hasFixedHeight ? "h-full min-h-0" : `shrink-0 ${SIZE_CLASS_NAMES[size]}`} ${isDataOpen ? "border-accent-500" : "border-surface-700"}`}
      >
        <div className="border-surface-700 flex shrink-0 flex-wrap items-start justify-between gap-x-3 gap-y-1 border-b pb-2">
          <div className="flex min-w-32 flex-1 items-start gap-1.5 in-data-built-in-dashboard:basis-72">
            <div className="min-w-0">
              <div className="text-surface-100 truncate text-[12px] font-medium">{title}</div>
              <div className="text-surface-400 truncate text-[11px]" title={subtitle}>
                {subtitle}
              </div>
            </div>
          </div>
          {!isEditingLayout && (
            <div className="flex max-w-full min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1">
              <ElementRunPickers />
              <FilterNote filteredBy={filteredBy} />
              <div data-print="hide" className="contents">
                {action}
                {elementItem?.onEditCopy && (
                  <ElementIconButton
                    icon={LuPencilLine}
                    label="Edit a copy"
                    ariaLabel={`Edit a copy of ${title}`}
                    onClick={elementItem.onEditCopy}
                  />
                )}
                <ElementDataButton
                  title={title}
                  data={data}
                  loadState={loadState}
                  source={dataSource ? { ...dataSource, filteredBy } : null}
                />
                <DownloadImageButton
                  title={title}
                  subtitle={subtitle}
                  fileName={dataFileName(
                    dataSource?.element ?? title,
                    dataSource?.run.label ?? "",
                    "png",
                  )}
                  figures={figures}
                  isRefreshing={loadState?.status === "ready" && loadState.isRefreshing}
                  bodyRef={bodyRef}
                />
                {elementItem && (
                  <ElementIconButton
                    icon={LuBookmarkPlus}
                    label="Save to My elements"
                    ariaLabel={`Save ${title} to My elements`}
                    onClick={saveElement}
                  />
                )}
              </div>
            </div>
          )}
        </div>
        <div className="flex min-h-0 flex-1">
          {sidePanel}
          <div ref={bodyRef} className="relative min-w-0 flex-1">
            <FigureContext.Provider value={register}>
              <ElementBody state={loadState}>{children}</ElementBody>
            </FigureContext.Provider>
          </div>
        </div>
      </section>
    </MapProvider>
  );
}
