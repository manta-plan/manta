// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import {
  connectionStatus,
  onConnectionStatus,
  reconnectRecord,
  setRecordCatalog,
  setRecordProject,
} from "../../lib/record-server/client";
import {
  getCarriers,
  getEntityCounts,
  getLocationZones,
  getLocations,
  getScenarioChanges,
  getScenarioChangeValues,
} from "../../lib/record-server/queries";
import { pickStore } from "../../lib/default-store";
import { listStores } from "../../lib/record-server/api";
import {
  loadRecordInfo,
  registerScenarioDiffs,
  withNewRevisions,
} from "../../lib/record-server/record-info";
import { registerView } from "../../lib/record-server/registrations";
import { initialScenario, scenarioCatalog, writeScenarioToUrl } from "../../lib/record-scenarios";
import type { RecordInfo } from "../../lib/record-server/types";
import { type ProjectStoreGet, type ProjectStoreSet, type LoadedRecord } from "../types";

type ScenarioParts = Omit<LoadedRecord, "info" | "scenarioChanges">;

// The record's info with `name` registered in the session: a revision other than
// the default scenario is registered when first shown.
async function withRevisionOpen(info: RecordInfo, name: string | null): Promise<RecordInfo> {
  const revision = info.revisions.find((item) => item.name === name);
  if (!revision || revision.open) return info;
  await registerView(info.id, revision.id);
  return {
    ...info,
    revisions: info.revisions.map((item) => (item === revision ? { ...item, open: true } : item)),
  };
}

// The scenarios that have a base, whose changes the panel lists.
function changedScenarios(info: RecordInfo): string[] {
  return info.revisions
    .filter((revision) => revision.kind === "scenario" && revision.parent)
    .map((revision) => revision.name);
}

// What differs per scenario: read from its registration, which every later
// query reads too.
async function fetchScenario(info: RecordInfo, scenario: string | null): Promise<ScenarioParts> {
  setRecordCatalog(scenarioCatalog(info, scenario));
  const [carriers, entityCounts, locations, zones, changes] = await Promise.all([
    getCarriers(),
    getEntityCounts(),
    getLocations(),
    getLocationZones(),
    scenario ? getScenarioChangeValues(scenario) : Promise.resolve(new Map()),
  ]);
  return {
    carriers: Object.fromEntries(carriers.map((carrier) => [carrier.carrier, carrier])),
    entityCounts,
    locations,
    zones,
    scenario,
    changes,
  };
}

// A project's store, on the scenario the URL names, else its base case. A
// project that names no store opens the one with results, else its first.
async function fetchRecord(project: string, store: string | null): Promise<LoadedRecord> {
  setRecordProject(project);
  const stores = await listStores(project);
  // A store the project no longer has (a name from before stores were copied into projects) is
  // replaced like an unnamed one: see pickStore.
  const name = pickStore(stores, store);
  if (!name) throw new Error("The project has no data store.");
  const opened = await loadRecordInfo(project, name);
  await registerScenarioDiffs(opened);
  const scenario = initialScenario(opened);
  const info = await withRevisionOpen(opened, scenario);
  const parts = await fetchScenario(info, scenario);
  return { info, scenarioChanges: await getScenarioChanges(changedScenarios(info)), ...parts };
}

export function createRecordSlice(set: ProjectStoreSet, get: ProjectStoreGet) {
  onConnectionStatus((status) => set({ connectionStatus: status }));
  return {
    connectionStatus: connectionStatus(),
    // Restores the link and keeps what's loaded; loads the record only if it
    // never loaded.
    reconnect: () => {
      reconnectRecord()
        .then(() => {
          if (get().recordStatus === "error") {
            const [project, store] = (get().recordRequest ?? "\n").split("\n");
            if (project) get().loadRecord(project, store || null);
          }
        })
        .catch((error: unknown) =>
          console.error("Failed to reconnect to the datarecord session", error),
        );
    },

    record: null,
    recordStatus: "idle" as const,
    recordError: null,
    recordRequest: undefined,
    // Loads a project's store; entering another project with the same store
    // keeps what's loaded.
    loadRecord: (project: string, store: string | null) => {
      const id = `${project}\n${store ?? ""}`;
      const { recordStatus, recordRequest } = get();
      if (id === recordRequest && (recordStatus === "loading" || recordStatus === "ready")) return;
      // Nothing of the previous record carries over.
      set({
        recordRequest: id,
        recordStatus: "loading",
        recordError: null,
        record: null,
        switchingScenario: null,
        scenarioChange: null,
      });
      fetchRecord(project, store)
        .then((record) => {
          if (get().recordRequest !== id) return;
          writeScenarioToUrl(record.info, record.scenario);
          set({ record, recordStatus: "ready" });
        })
        .catch((error: unknown) => {
          console.error("Failed to load the record", error);
          if (get().recordRequest !== id) return;
          set({
            recordStatus: "error",
            recordError: error instanceof Error ? error.message : String(error),
          });
        });
    },

    refreshRevisions: async () => {
      const { record, recordRequest } = get();
      const project = recordRequest?.split("\n")[0];
      if (!record || !project) return;
      const info = await withNewRevisions(project, record.info);
      const current = get().record;
      if (info !== record.info && current?.info === record.info) {
        set({ record: { ...current, info } });
      }
    },

    switchingScenario: null,
    showScenario: (name: string) => {
      const { record, switchingScenario } = get();
      if (!record || name === (switchingScenario ?? record.scenario)) return;
      set({ switchingScenario: name });
      withRevisionOpen(record.info, name)
        .then(async (info) => ({ info, parts: await fetchScenario(info, name) }))
        .then(({ info, parts }) => {
          const current = get().record;
          if (get().switchingScenario !== name || !current) return;
          writeScenarioToUrl(info, name);
          set({ record: { ...current, info, ...parts }, switchingScenario: null });
        })
        .catch((error: unknown) => {
          console.error(`Failed to load the scenario ${name}`, error);
          if (get().switchingScenario !== name) return;
          // Back to the scenario still shown.
          const current = get().record;
          if (current) setRecordCatalog(scenarioCatalog(current.info, current.scenario));
          set({ switchingScenario: null });
        });
    },
  };
}
