// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import {
  connectionStatus,
  onConnectionStatus,
  reconnectRecord,
} from "../../lib/record-server/client";
import {
  getSetup,
  getScenarioChanges,
  getScenarioChangeValues,
} from "../../lib/record-server/queries";
import {
  loadProjectRecordInfo,
  scenarioDiffs,
  withNewRevisions,
} from "../../lib/record-server/record-info";
import { RecordHandle } from "../../lib/record-server/handle";
import { getIn } from "../../../../utils/jsonObject";
import { likelyDashboardResult } from "../../../analyse/lib/initial-result";
import { initialScenario, revisionId, writeScenarioToUrl } from "../../lib/record-scenarios";
import type { RecordInfo, Revision } from "../../lib/record-server/types";
import { type ProjectStoreGet, type ProjectStoreSet, type LoadedRecord } from "../types";

type ScenarioParts = Omit<LoadedRecord, "info" | "scenarioChanges">;

async function openRevision(
  recordHandle: RecordHandle,
  info: RecordInfo,
  name: string | null,
): Promise<Revision> {
  const revision = info.revisions.find((item) => item.name === name);
  if (!revision) throw new Error(`The record has no revision ${name} to show.`);
  if (revision.open) return revision;
  const { manifest } = await recordHandle.withRevision(revision.id).register();
  if (revision.kind !== "result") return { ...revision, open: true };
  const results = getIn(manifest, ["files", "attributes"]);
  if (!Array.isArray(results) || !results.every((attribute) => typeof attribute === "string"))
    throw new Error(`The result manifest for ${revision.name} has no valid attribute list.`);
  return { ...revision, open: true, results };
}

function withOpen(info: RecordInfo, opened: Revision): RecordInfo {
  return {
    ...info,
    revisions: info.revisions.map((item) =>
      item.name === opened.name ? { ...item, open: opened.open, results: opened.results } : item,
    ),
  };
}

// The scenarios that have a base, whose changes the panel lists.
function changedScenarios(info: RecordInfo): string[] {
  return info.revisions
    .filter((revision) => revision.kind === "scenario" && revision.parent)
    .map((revision) => revision.name);
}

/**
 * What a scenario made, or moved to a new revision, after the record loaded changes: its diff
 * pair, which a read registers when it names it, and its row of changes, which the load reads for
 * the scenarios it found. Null when `info` holds no such scenario.
 */
async function changesOfNewScenarios(record: LoadedRecord, info: RecordInfo) {
  const known = new Map(record.info.revisions.map((revision) => [revision.name, revision.id]));
  const byName = new Map(info.revisions.map((revision) => [revision.name, revision.id]));
  if (changedScenarios(info).every((name) => known.get(name) === byName.get(name))) return null;
  const diffs = scenarioDiffs(info);
  const scenarioChanges = await getScenarioChanges(
    record.handle.withDiffs(diffs),
    changedScenarios(info),
  );
  return { diffs, scenarioChanges };
}

// What differs per scenario: read from its registration, through the handle
// every later read of it goes through too.
async function fetchScenario(
  recordHandle: RecordHandle,
  info: RecordInfo,
  scenario: string | null,
): Promise<ScenarioParts> {
  const handle = recordHandle.withRevision(revisionId(info, scenario));
  const [{ carriers, entityCounts, locations, zones }, changes] = await Promise.all([
    getSetup(handle),
    scenario ? getScenarioChangeValues(handle, scenario) : Promise.resolve(new Map()),
  ]);
  return {
    handle,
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
  const opened = await loadProjectRecordInfo(project, store, signal);
  signal.throwIfAborted();
  const diffs = scenarioDiffs(opened);
  const recordHandle = new RecordHandle(
    project,
    opened.id,
    revisionId(opened, opened.defaultScenario),
    diffs,
    signal,
  );
  const scenario = initialScenario(opened, likelyDashboardResult(opened, window.location.pathname));
  const info = withOpen(opened, await openRevision(recordHandle, opened, scenario));
  const parts = await fetchScenario(recordHandle, info, scenario);
  return { info, scenarioChanges: null, ...parts };
}

export function createRecordSlice(set: ProjectStoreSet, get: ProjectStoreGet) {
  onConnectionStatus((status) => set({ connectionStatus: status }));
  // The load and the scenario switch under way: a new one aborts the last.
  let loading: AbortController | null = null;
  let switching: AbortController | null = null;
  function resetRecord(request?: string) {
    loading?.abort();
    switching?.abort();
    set({
      recordRequest: request,
      recordStatus: request === undefined ? "idle" : "loading",
      recordError: null,
      record: null,
      scenarioChangesError: null,
      switchingScenario: null,
      scenarioChange: null,
    });
  }

  /**
   * The record shown, while it is still `loaded`'s and its changes are still unread: null when
   * another load replaced it, or refreshRevisions already read its changes.
   */
  function unreadRecord(loaded: LoadedRecord): LoadedRecord | null {
    const current = get().record;
    if (!current || current.handle.signal !== loaded.handle.signal) return null;
    return current.scenarioChanges === null ? current : null;
  }

  /**
   * Adds the changes of every changed scenario to the record once they are read: the page shows
   * without them, and only the Scenarios panel lists them. A record that was replaced meanwhile,
   * or whose changes refreshRevisions already read, keeps its own. A failure is kept in
   * scenarioChangesError, for the Scenarios panel to offer a retry.
   */
  function readScenarioChanges(loaded: LoadedRecord) {
    set({ scenarioChangesError: null });
    getScenarioChanges(loaded.handle, changedScenarios(loaded.info))
      .then((scenarioChanges) => {
        const current = unreadRecord(loaded);
        if (current) set({ record: { ...current, scenarioChanges } });
      })
      .catch((error: unknown) => {
        if (loaded.handle.signal?.aborted || !unreadRecord(loaded)) return;
        console.error("Failed to read the changes of the record's scenarios", error);
        set({ scenarioChangesError: error instanceof Error ? error.message : String(error) });
      });
  }

  return {
    connectionStatus: connectionStatus(),
    // Restores the link and keeps what's loaded; loads the record only if it
    // never loaded.
    reconnect: () => {
      const request = get().recordRequest;
      const [project, store] = (request ?? "\n").split("\n");
      if (!project) throw new Error("No project is open to reconnect to.");
      reconnectRecord(project)
        .then(() => {
          if (get().recordRequest === request && get().recordStatus === "error")
            get().loadRecord(project, store || null);
        })
        .catch((error: unknown) =>
          console.error("Failed to reconnect to the datarecord session", error),
        );
    },

    record: null,
    recordStatus: "idle" as const,
    recordError: null,
    recordRequest: undefined,
    scenarioChangesError: null,
    retryScenarioChanges: () => {
      const { record } = get();
      if (record && record.scenarioChanges === null) readScenarioChanges(record);
    },
    clearRecord: () => resetRecord(),
    // Loads a project's store; entering another project with the same store
    // keeps what's loaded.
    loadRecord: (project: string, store: string | null) => {
      const id = `${project}\n${store ?? ""}`;
      const { recordStatus, recordRequest } = get();
      if (id === recordRequest && (recordStatus === "loading" || recordStatus === "ready")) return;
      resetRecord(id);
      const controller = new AbortController();
      loading = controller;
      fetchRecord(project, store, controller.signal)
        .then((record) => {
          controller.signal.throwIfAborted();
          writeScenarioToUrl(record.info, record.scenario);
          set({ record, recordStatus: "ready" });
          readScenarioChanges(record);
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

    // Adds what the store gained, again when a scenario switch changed the record meanwhile. A
    // shown scenario that moved to a new revision is read again.
    refreshRevisions: async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const { record } = get();
        if (!record) return;
        const info = await withNewRevisions(record.handle.project, record.info);
        if (info === record.info) return;
        const changed = await changesOfNewScenarios(record, info);
        const current = get().record;
        if (current?.info !== record.info) continue;
        set({
          record: {
            ...current,
            info,
            ...(changed && {
              handle: current.handle.withDiffs(changed.diffs),
              scenarioChanges: changed.scenarioChanges,
            }),
          },
        });
        const shown = current.scenario;
        const { switchingScenario } = get();
        if (shown && (switchingScenario === null || switchingScenario === shown)) {
          const updated = info.revisions.find((item) => item.name === shown);
          if (updated && updated.id !== revisionId(record.info, shown))
            get().showScenario(shown, { reload: true });
        }
        return;
      }
    },

    switchingScenario: null,
    showScenario: (name: string, options?: { reload?: boolean }) => {
      const { record, switchingScenario } = get();
      if (!record) return;
      if (get().shownDraftId) set({ shownDraftId: null });
      const open = get().scenarioChange;
      if (!options?.reload && open && open.scenario !== name) set({ scenarioChange: null });
      if (!options?.reload && name === (switchingScenario ?? record.scenario)) return;
      switching?.abort();
      const controller = new AbortController();
      switching = controller;
      const { signal } = controller;
      set({ switchingScenario: name });
      const loadSignal = record.handle.signal;
      const reads = record.handle.withSignal(
        loadSignal ? AbortSignal.any([loadSignal, signal]) : signal,
      );
      openRevision(reads, record.info, name)
        .then(async (opened) => {
          signal.throwIfAborted();
          const parts = await fetchScenario(reads, record.info, name);
          signal.throwIfAborted();
          const latest = get().record!;
          if (revisionId(latest.info, name) !== parts.handle.revision) {
            get().showScenario(name, { reload: true });
            return;
          }
          const shown = withOpen(latest.info, opened);
          writeScenarioToUrl(shown, name);
          const handle = record.handle.withRevision(parts.handle.revision);
          set({
            record: { ...latest, info: shown, ...parts, handle },
            switchingScenario: null,
          });
        })
        .catch((error: unknown) => {
          if (signal.aborted) return;
          console.error(`Failed to load the scenario ${name}`, error);
          set({ switchingScenario: null });
        });
    },
  };
}
