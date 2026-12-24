// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Dialog } from "@base-ui/react/dialog";
import { LuDatabase, LuRotateCw, LuX } from "react-icons/lu";
import type { ProjectResponse } from "../api";
import { pickStore } from "../../project/lib/default-store";
import type { StoreSummary } from "../../project/lib/record-server/api";
import { useProjects, useProjectStores } from "../lib/home-data";
import type { HomeData } from "../lib/home-data";
import { StoreDescription } from "./store-description";

/**
 * The data store `project` opens, as pickStore chooses it, from the same read as the Data
 * Catalogue's. The other stores copied into the project are left out: the project works on
 * this one, so only its attribution applies.
 */
function useStoresOf(project: string): HomeData<StoreSummary[]> {
  const projects = useProjects();
  const stores = useProjectStores(projects.status === "ready" ? projects.data : undefined);
  if (projects.status !== "ready") return projects;
  if (stores.status !== "ready") return stores;
  const held = stores.data.find((entry) => entry.project === project)?.stores ?? [];
  const opened = pickStore(held, null);
  return { status: "ready", data: held.filter((store) => store.name === opened) };
}

/** The data store one project opens: its name and description. */
export function ProjectStoresList({ project }: { project: string }) {
  const stores = useStoresOf(project);

  if (stores.status === "loading")
    return (
      <p role="status" className="text-surface-400 text-[12px]">
        Loading data stores…
      </p>
    );
  if (stores.status === "error")
    return (
      <div role="alert" className="text-surface-400 text-[12px]" title={stores.error}>
        <p>Can't read the data stores.</p>
        <button
          type="button"
          onClick={stores.retry}
          className="border-surface-600 bg-surface-800 text-surface-200 hover:bg-surface-700 focus-visible:border-accent-500 mt-3 flex h-7 items-center gap-1.5 rounded border px-2 text-[12px] font-medium outline-none"
        >
          <LuRotateCw size={12} />
          Try again
        </button>
      </div>
    );
  if (stores.data.length === 0)
    return <p className="text-surface-400 text-[12px]">This project has no data stores yet.</p>;

  return (
    <ul className="divide-surface-700 flex flex-col divide-y">
      {stores.data.map((store) => (
        <li key={store.name} className="py-3 first:pt-0 last:pb-0">
          <h3 className="text-surface-50 flex items-center gap-2 text-[13px] font-medium">
            <LuDatabase size={14} className="text-accent-400 shrink-0" />
            {store.label}
          </h3>
          {store.label !== store.name && (
            <p className="text-surface-500 ml-6 font-mono text-[11px]">{store.name}</p>
          )}
          <p className="text-surface-300 mt-1.5 ml-6 text-[12px] leading-5 wrap-break-word">
            {store.description ? <StoreDescription description={store.description} /> : "—"}
          </p>
        </li>
      ))}
    </ul>
  );
}

/** A project's info: the data store it opens, with its description and attribution. */
export function ProjectInfoDialog({
  project,
  onClose,
}: {
  project: ProjectResponse | null;
  onClose: () => void;
}) {
  return (
    <Dialog.Root open={project !== null} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Popup className="border-surface-600 bg-surface-800 fixed top-1/2 left-1/2 z-40 flex max-h-[calc(100vh-64px)] w-[560px] max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-lg border shadow-2xl shadow-black/50 outline-none">
          <div className="flex items-start justify-between gap-4 px-5 pt-5">
            <div className="min-w-0">
              <Dialog.Title className="text-surface-50 text-[14px] font-semibold wrap-anywhere">
                {project?.name}
              </Dialog.Title>
              <Dialog.Description className="text-surface-400 mt-1 text-[12px]">
                Project details and data stores
              </Dialog.Description>
            </div>
            <Dialog.Close
              aria-label="Close"
              className="text-surface-400 hover:text-surface-100 focus-visible:text-surface-100 rounded outline-none"
            >
              <LuX size={16} />
            </Dialog.Close>
          </div>
          <div className="mt-4 min-h-0 overflow-y-auto px-5 pb-5">
            {project?.description && (
              <div className="border-surface-700 mb-4 border-b pb-4">
                <h3 className="text-surface-50 text-[13px] font-medium">Project description</h3>
                <p className="text-surface-300 mt-1.5 text-[12px] leading-5 wrap-anywhere whitespace-pre-wrap">
                  {project.description}
                </p>
              </div>
            )}
            {project && <ProjectStoresList project={project.uuid} />}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
