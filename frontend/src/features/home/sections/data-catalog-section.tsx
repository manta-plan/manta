// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";
import { LuDatabase } from "react-icons/lu";
import { listStores } from "../../project/lib/record-server/api";
import type { StoreSummary } from "../../project/lib/record-server/api";
import { HomeCard, HomeSectionFrame } from "../components/home-primitives";
import { SectionHeader } from "../components/section-header";
import { useAppStore } from "../store";

type ProjectStore = StoreSummary & { project: string };

function StoreRow({ store }: { store: ProjectStore }) {
  return (
    <tr className="border-surface-700 hover:bg-surface-800/60 border-b last:border-0">
      <td className="px-4 py-2.5" title={store.description || undefined}>
        <span className="text-surface-50 flex items-center gap-2">
          <LuDatabase size={14} className="text-accent-400 shrink-0" />
          {store.label}
        </span>
        {store.label !== store.name && (
          <span className="text-surface-500 ml-6 block font-mono text-[11px]">{store.name}</span>
        )}
      </td>
      <td className="text-surface-300 px-4 py-2.5">{store.project}</td>
      <td className="text-surface-300 px-4 py-2.5">{store.description ?? "—"}</td>
    </tr>
  );
}

// The data stores of the user's projects: datarecord stores in each project's
// folder, which the backend fills with the example stores when it creates a
// project.
export function DataCatalogSection() {
  const projects = useAppStore((state) => state.projects);
  const [stores, setStores] = useState<ProjectStore[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all(
      projects.map(async (project) =>
        (await listStores(project.id)).map((store) => ({ ...store, project: project.name })),
      ),
    )
      .then((found) => !cancelled && setStores(found.flat()))
      .catch((failure: unknown) => {
        if (!cancelled) setError(failure instanceof Error ? failure.message : String(failure));
      });
    return () => {
      cancelled = true;
    };
  }, [projects]);

  return (
    <HomeSectionFrame>
      <SectionHeader title="Data Catalogue" description="The data stores of your projects." />

      <HomeCard className="overflow-hidden p-0">
        <table className="w-full text-left text-[12px]">
          <thead>
            <tr className="border-surface-700 bg-surface-800 text-surface-400 border-b text-[11px] tracking-wide uppercase">
              <th className="px-4 py-2 font-medium">Name</th>
              <th className="px-4 py-2 font-medium">Project</th>
              <th className="px-4 py-2 font-medium">Description</th>
            </tr>
          </thead>
          <tbody>
            {stores?.map((store) => (
              <StoreRow key={`${store.project}/${store.name}`} store={store} />
            ))}
            {(!stores || stores.length === 0) && (
              <tr>
                <td
                  colSpan={3}
                  className="text-surface-400 px-4 py-8 text-center"
                  title={error ?? undefined}
                >
                  {error
                    ? "Can't read the data stores."
                    : stores
                      ? "No data stores yet."
                      : "Loading data stores…"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </HomeCard>
    </HomeSectionFrame>
  );
}
