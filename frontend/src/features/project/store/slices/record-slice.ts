// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import {
  connectionStatus,
  onConnectionStatus,
  reconnectRecord,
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
import { loadRecordInfo, registerScenarioDiffs } from "../../lib/record-server/record-info";
import { registerView } from "../../lib/record-server/registrations";
import { RecordScope } from "../../lib/record-server/scope";
import { initialScenario, scenarioPrefix, writeScenarioToUrl } from "../../lib/record-scenarios";
import type { RecordInfo } from "../../lib/record-server/types";
import { type ProjectStoreGet, type ProjectStoreSet, type LoadedRecord } from "../types";

type ScenarioParts = Omit<LoadedRecord, "info" | "scenarioChanges">;

// The record's info with `name` registered in the session: a revision other than
// the default scenario is registered when first shown.
async function withRevisionOpen(
  project: string,
  info: RecordInfo,
  name: string | null,
): Promise<RecordInfo> {
  const revision = info.revisions.find((item) => item.name === name);
  if (!revision || revision.open) return info;
  await registerView(project, info.id, revision.id);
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

// What differs per scenario: read from its registration, through the scope
// every later read of it goes through too.
async function fetchScenario(
  record: RecordScope,
  info: RecordInfo,
  scenario: string | null,
): Promise<ScenarioParts> {
  const scope = record.withPrefix(scenarioPrefix(info, scenario));
  const [carriers, entityCounts, locations, zones, changes] = await Promise.all([
    getCarriers(scope),
    getEntityCounts(scope),
    getLocations(scope),
    getLocationZones(scope),
    scenario ? getScenarioChangeValues(scope, scenario) : Promise.resolve(new Map()),
  ]);
  return {
    scope,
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
// Stops at the first step after `signal` aborts: a newer load took over.
async function fetchRecord(
  project: string,
  store: string | null,
  signal: AbortSignal,
): Promise<LoadedRecord> {
  const stores = await listStores(project);
  signal.throwIfAborted();
  // A store the project no longer has (a name from before stores were copied into projects) is
  // replaced like an unnamed one: see pickStore.
  const name = pickStore(stores, store);
  if (!name) throw new Error("The project has no data store.");
  const opened = await loadRecordInfo(project, name, signal);
  signal.throwIfAborted();
  const diffs = await registerScenarioDiffs(project, opened);
  signal.throwIfAborted();
  const scenario = initialScenario(opened);
  const info = await withRevisionOpen(project, opened, scenario);
  signal.throwIfAborted();
  const record = new RecordScope(
    project,
    name,
    scenarioPrefix(info, info.defaultScenario),
    diffs,
    signal,
  );
  const parts = await fetchScenario(record, info, scenario);
  signal.throwIfAborted();
  const scenarioChanges = await getScenarioChanges(parts.scope, changedScenarios(info));
  signal.throwIfAborted();
  return { info, scenarioChanges, ...parts };
}

export function createRecordSlice(set: ProjectStoreSet, get: ProjectStoreGet) {
  onConnectionStatus((status) => set({ connectionStatus: status }));
  // The load and the scenario switch under way: a new one aborts the last.
  let loading: AbortController | null = null;
  let switching: AbortController | null = null;
  return {
    connectionStatus: connectionStatus(),
    // Restores the link and keeps what's loaded; loads the record only if it
    // never loaded.
    reconnect: () => {
      const [project, store] = (get().recordRequest ?? "\n").split("\n");
      if (!project) throw new Error("No project is open to reconnect to.");
      reconnectRecord(project)
        .then(() => {
          if (get().recordStatus === "error") get().loadRecord(project, store || null);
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
      loading?.abort();
      switching?.abort();
      const controller = new AbortController();
      loading = controller;
      // Nothing of the previous record carries over.
      set({
        recordRequest: id,
        recordStatus: "loading",
        recordError: null,
        record: null,
        switchingScenario: null,
        scenarioChange: null,
      });
      fetchRecord(project, store, controller.signal)
        .then((record) => {
          controller.signal.throwIfAborted();
          writeScenarioToUrl(record.info, record.scenario);
          set({ record, recordStatus: "ready" });
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          console.error("Failed to load the record", error);
          set({
            recordStatus: "error",
            recordError: error instanceof Error ? error.message : String(error),
          });
        });
    },

    switchingScenario: null,
    showScenario: (name: string) => {
      const { record, switchingScenario } = get();
      if (!record || name === (switchingScenario ?? record.scenario)) return;
      switching?.abort();
      const controller = new AbortController();
      switching = controller;
      const { signal } = controller;
      set({ switchingScenario: name });
      withRevisionOpen(record.scope.project, record.info, name)
        .then(async (info) => {
          signal.throwIfAborted();
          const parts = await fetchScenario(record.scope, info, name);
          signal.throwIfAborted();
          writeScenarioToUrl(info, name);
          set({ record: { ...record, info, ...parts }, switchingScenario: null });
        })
        .catch((error: unknown) => {
          if (signal.aborted) return;
          console.error(`Failed to load the scenario ${name}`, error);
          set({ switchingScenario: null });
        });
    },
  };
}
