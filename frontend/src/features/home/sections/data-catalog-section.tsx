// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { LuDatabase, LuRotateCw } from "react-icons/lu";
import { Dialog } from "@base-ui/react/dialog";
import { useState } from "react";
import type { StoreSummary } from "../../project/lib/record-server/api";
import { SidebarSkeletonBlock } from "../../../components/element-states";
import { skeletonWidth } from "../../project/lib/skeleton";
import { HomeCard, HomeSectionFrame } from "../components/home-primitives";
import { StoreDescription } from "../components/store-description";
import { SectionHeader } from "../components/section-header";
import { useProjects, useProjectStores, previewLimit, useStorePreview } from "../lib/home-data";
import type { HomeData } from "../lib/home-data";
import { descriptionText } from "../lib/description-links";

type ProjectStore = StoreSummary & { project: string; projectId: string };

function StorePreview({ store }: { store: ProjectStore }) {
  const [selected, setSelected] = useState("");
  const { info, record, revision, tables, active, rows } = useStorePreview(
    store.projectId,
    store,
    selected,
  );
  const columns = Object.keys(rows.data?.[0] ?? {});
  return (
    <>
      <Dialog.Title className="text-sm font-semibold wrap-anywhere">{store.label}</Dialog.Title>
      <Dialog.Description className="text-surface-300 text-xs">
        {store.project} · {revision?.label} · Up to {previewLimit} rows per table
      </Dialog.Description>
      {tables.length > 0 && (
        <select
          aria-label="Data table"
          value={active?.id}
          onChange={(event) => setSelected(event.target.value)}
          className="bg-surface-900 border-surface-600 max-w-full self-start rounded border p-2 text-xs"
        >
          {tables.map(({ id, schema, table }) => (
            <option key={id} value={id}>
              {schema}.{table}
            </option>
          ))}
        </select>
      )}
      {info.error || rows.error ? (
        <p role="alert" className="text-danger-300 text-xs">
          Could not read the data. {String(info.error ?? rows.error)}{" "}
          <button
            type="button"
            className="underline"
            onClick={() => void (info.error ? info.mutate() : rows.mutate())}
          >
            Try again
          </button>
        </p>
      ) : record && !revision ? (
        <p role="alert">The default scenario is missing.</p>
      ) : record && !active ? (
        <p>No tables are available.</p>
      ) : !rows.data ? (
        <p role="status">Loading data…</p>
      ) : !rows.data.length ? (
        <p>This table has no rows.</p>
      ) : (
        <div className="min-h-0 overflow-auto">
          <table className="w-full text-left text-xs whitespace-nowrap">
            <thead className="bg-surface-900 sticky top-0">
              <tr>
                {columns.map((column) => (
                  <th key={column} className="px-3 py-2">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.data.map((row, index) => (
                <tr key={index} className="border-surface-700 border-b">
                  {columns.map((column) => (
                    <td key={column} className="px-3 py-1.5">
                      {row[column] === null ? <i>NULL</i> : String(row[column])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Dialog.Close className="text-accent-300 self-end text-xs">Close</Dialog.Close>
    </>
  );
}

function StoreRow({ store }: { store: ProjectStore }) {
  return (
    <tr className="border-surface-700 hover:bg-surface-800/60 border-b align-top last:border-0">
      <td
        className="px-4 py-2.5"
        title={store.description ? descriptionText(store.description) : undefined}
      >
        <Dialog.Root>
          <Dialog.Trigger
            className="text-accent-300 flex items-center gap-2 text-left underline-offset-2 hover:underline"
            aria-label={`View data in ${store.label} for ${store.project}`}
          >
            <LuDatabase size={14} className="shrink-0" />
            {store.label}
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/50" />
            <Dialog.Popup className="bg-surface-800 text-surface-100 border-surface-600 fixed top-1/2 left-1/2 z-40 flex max-h-[85vh] w-[min(90vw,64rem)] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-lg border p-5 text-sm shadow-xl">
              <StorePreview store={store} />
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
        {store.label !== store.name && (
          <span className="text-surface-500 ml-6 block font-mono text-[11px]">{store.name}</span>
        )}
      </td>
      <td className="text-surface-300 px-4 py-2.5">{store.project}</td>
      <td className="text-surface-300 w-1/2 px-4 py-2.5 leading-5 wrap-break-word">
        {store.description ? <StoreDescription description={store.description} /> : "—"}
      </td>
    </tr>
  );
}

/** Rows in the stores' shape while they load: an icon and a name, a project, a description. */
function StoreSkeletonRows() {
  return (
    <>
      {[0, 1, 2].map((row) => (
        <tr key={row} aria-hidden className="border-surface-700 border-b last:border-0">
          <td className="px-4 py-2.5">
            <span className="flex h-[18px] items-center gap-2">
              <SidebarSkeletonBlock className="h-3.5 w-3.5 shrink-0" />
              <SidebarSkeletonBlock className="h-3" style={{ width: skeletonWidth(row) }} />
            </span>
          </td>
          <td className="px-4 py-2.5">
            <SidebarSkeletonBlock className="h-3" style={{ width: skeletonWidth(row + 3) }} />
          </td>
          <td className="px-4 py-2.5">
            <SidebarSkeletonBlock className="h-3" style={{ width: skeletonWidth(row + 5) }} />
          </td>
        </tr>
      ))}
    </>
  );
}

/** A row across the table for what stands in for the stores: a note, or a failure with a retry. */
function NoteRow({ note, error, onRetry }: { note: string; error?: string; onRetry?: () => void }) {
  return (
    <tr>
      <td colSpan={3} className="text-surface-400 px-4 py-8 text-center" title={error}>
        <span role={onRetry ? "alert" : undefined}>{note}</span>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="border-surface-600 bg-surface-800 text-surface-200 hover:bg-surface-700 focus-visible:border-accent-500 mx-auto mt-3 flex h-7 items-center gap-1.5 rounded border px-2 text-[12px] font-medium outline-none"
          >
            <LuRotateCw size={12} />
            Try again
          </button>
        )}
      </td>
    </tr>
  );
}

/** The stores of every project as table rows, each with its project's current name. */
function useStoreRows(): HomeData<ProjectStore[]> {
  const projects = useProjects();
  const stores = useProjectStores(projects.status === "ready" ? projects.data : undefined);
  if (projects.status !== "ready") return projects;
  if (stores.status !== "ready") return stores;
  const names = new Map(projects.data.map((project) => [project.uuid, project.name]));
  return {
    status: "ready",
    data: stores.data.flatMap(({ project, stores: found }) =>
      found.map((store) => ({
        ...store,
        projectId: project,
        project: names.get(project) ?? project,
      })),
    ),
  };
}

// The data stores of the user's projects: datarecord stores in each project's
// folder, which the backend fills with the example stores when it creates a
// project.
export function DataCatalogSection() {
  const rows = useStoreRows();

  return (
    <HomeSectionFrame>
      <SectionHeader title="Data Catalogue" description="The data stores of your projects." />

      <HomeCard className="overflow-hidden p-0">
        <table
          className="w-full text-left text-[12px]"
          aria-busy={rows.status === "loading"}
          aria-label={rows.status === "loading" ? "Loading data stores" : undefined}
        >
          <thead>
            <tr className="border-surface-700 bg-surface-800 text-surface-400 border-b text-[11px] tracking-wide uppercase">
              <th className="px-4 py-2 font-medium">Name</th>
              <th className="px-4 py-2 font-medium">Project</th>
              <th className="px-4 py-2 font-medium">Description</th>
            </tr>
          </thead>
          <tbody>
            {rows.status === "loading" ? (
              <StoreSkeletonRows />
            ) : rows.status === "error" ? (
              <NoteRow note="Can't read the data stores." error={rows.error} onRetry={rows.retry} />
            ) : rows.data.length === 0 ? (
              <NoteRow note="No data stores yet." />
            ) : (
              rows.data.map((store) => (
                <StoreRow key={`${store.projectId}/${store.name}`} store={store} />
              ))
            )}
          </tbody>
        </table>
      </HomeCard>
    </HomeSectionFrame>
  );
}
