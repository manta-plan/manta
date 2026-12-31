// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect } from "react";
import useSWR, { useSWRConfig } from "swr";
import { PREVIEW_ROWS } from "../../../components/table-preview";
import { isGuestSession, useSessionUser } from "../../auth/session";
import { sqlName } from "../../project/lib/record-server/client";
import { RecordHandle } from "../../project/lib/record-server/handle";
import { listStores } from "../../project/lib/record-server/api";
import type { StoreSummary } from "../../project/lib/record-server/api";
import { loadProjectRecordInfo, loadRecordInfo } from "../../project/lib/record-server/record-info";
import { getMcpStatus, listPersonalTokens, listProjects } from "../api";
import type { PersonalToken, ProjectResponse } from "../api";
import { useAppStore } from "../store";

/**
 * The home page's reads, cached first: the cached copy is the source of truth
 * and is only replaced when a local change asks for it (`useProjectsCache`).
 */
const CACHE_FIRST = {
  revalidateOnFocus: false,
  revalidateOnReconnect: false,
  revalidateIfStale: false,
  shouldRetryOnError: false,
};

/** What a home section has of its data: nothing yet, a failure with a way to retry, or the data. */
export type HomeData<T> =
  | { status: "loading" }
  | { status: "error"; error: string; retry: () => void }
  | { status: "ready"; data: T };

/** The stores of one project, by the project's uuid. */
export type ProjectStores = { project: string; stores: StoreSummary[] };

/** The cache key of a user's projects; the user is part of it so a second sign-in never reads the first's. */
export function projectsKey(user: string) {
  return ["home", "projects", user] as const;
}

export function projectKey(user: string, projectUuid: string) {
  return ["project", user, projectUuid] as const;
}

/** The cache key of the stores of a user's projects, which a renamed project leaves unchanged. */
export function projectStoresKey(user: string, projectUuids: string[]) {
  return ["home", "project-stores", user, ...projectUuids] as const;
}

/** The cache key of whether a project's default scenario is registered, so the project opens at once. */
export function projectReadyKey(user: string, projectUuid: string) {
  return ["home", "project-ready", user, projectUuid] as const;
}

function homeData<T>(data: T | undefined, error: unknown, retry: () => void): HomeData<T> {
  if (data !== undefined) return { status: "ready", data };
  if (error !== undefined)
    return {
      status: "error",
      error: error instanceof Error ? error.message : String(error),
      retry,
    };
  return { status: "loading" };
}

function useUserId(): string | null {
  return useSessionUser()?.claims.sub ?? null;
}

/**
 * The signed-in user's projects, read once and then served from the cache.
 * The app store is brought in line with them, cached or not, because the
 * project pages read a project from the store.
 */
export function useProjects(): HomeData<ProjectResponse[]> {
  const user = useUserId();
  const syncProjects = useAppStore((state) => state.syncProjects);
  const { data, error, mutate } = useSWR(
    user === null ? null : projectsKey(user),
    async () => (await listProjects()).items,
    CACHE_FIRST,
  );
  useEffect(() => {
    if (data !== undefined) syncProjects(data);
  }, [data, syncProjects]);
  return homeData(data, error, () => void mutate());
}

/** The data stores of `projects`, read once per set of projects; loading while `projects` is undefined. */
export function useProjectStores(
  projects: ProjectResponse[] | undefined,
): HomeData<ProjectStores[]> {
  const user = useUserId();
  const uuids = projects?.map((project) => project.uuid);
  const { data, error, mutate } = useSWR(
    user === null || uuids === undefined ? null : projectStoresKey(user, uuids),
    () =>
      Promise.all(
        (uuids ?? []).map(async (project) => ({ project, stores: await listStores(project) })),
      ),
    CACHE_FIRST,
  );
  return homeData(data, error, () => void mutate());
}

/**
 * Prepares a project for opening: registers its default scenario in its session, the step the
 * project page would otherwise wait for. The registration is shared with the page's own load.
 * Ready once it is registered; a failure leaves the project open to enter, where the page
 * loads the record itself.
 */
export function useProjectReadiness(projectUuid: string): HomeData<true> {
  const user = useUserId();
  const { data, error, mutate } = useSWR(
    user === null ? null : projectReadyKey(user, projectUuid),
    async () => {
      await loadProjectRecordInfo(projectUuid, null, new AbortController().signal);
      return true as const;
    },
    CACHE_FIRST,
  );
  return homeData(data, error, () => void mutate());
}

function useMcpStatus() {
  const user = useUserId();
  const canAsk = user !== null && !isGuestSession();
  const { data, error } = useSWR(
    canAsk ? ["home", "mcp-status", user] : null,
    getMcpStatus,
    CACHE_FIRST,
  );
  return { canAsk, data, error };
}

/**
 * Whether the signed-in user can connect an assistant through MCP: the instance has it on and
 * the user is not a guest. A status that cannot be read counts as off.
 */
export function useMcpAccess(): "loading" | "available" | "unavailable" {
  const { canAsk, data, error } = useMcpStatus();
  if (!canAsk) return "unavailable";
  if (data !== undefined) return data.enabled ? "available" : "unavailable";
  return error === undefined ? "loading" : "unavailable";
}

/** Whether a token can let an assistant propose changes. A status that cannot be read counts as no. */
export function useMcpChangesEnabled(): boolean {
  return useMcpStatus().data?.changes_enabled === true;
}

/**
 * The user's active tokens, without the tokens themselves. Read again on each visit and when the
 * window regains focus, as an assistant's use of a token changes when it was last used.
 */
export function usePersonalTokens() {
  const user = useUserId();
  const { data, error, mutate } = useSWR(
    user === null ? null : ["home", "personal-tokens", user],
    async () => (await listPersonalTokens()).items,
    { shouldRetryOnError: false },
  );
  const refresh = () => void mutate();
  return {
    tokens: homeData<PersonalToken[]>(data, error, refresh),
    refresh,
    remove: (uuid: string) =>
      void mutate((tokens) => tokens?.filter((token) => token.uuid !== uuid), {
        revalidate: false,
      }),
  };
}

/** The changes a create, rename or delete makes to the cached projects. */
export function useProjectsCache() {
  const user = useUserId();
  const { mutate } = useSWRConfig();
  const change = (update: (projects: ProjectResponse[]) => ProjectResponse[]) => {
    if (user === null) return;
    void mutate<ProjectResponse[]>(
      projectsKey(user),
      (projects) => (projects === undefined ? undefined : update(projects)),
      { revalidate: false },
    );
  };
  return {
    /** Reads the list again, for a new project whose place in it the backend decides. */
    refresh: () => {
      if (user !== null) void mutate(projectsKey(user));
    },
    replace: (saved: ProjectResponse) => {
      if (user === null) return;
      void mutate(projectKey(user, saved.uuid), saved, { revalidate: false });
      change((projects) =>
        projects.map((project) => (project.uuid === saved.uuid ? saved : project)),
      );
    },
    remove: (uuid: string) =>
      change((projects) => projects.filter((project) => project.uuid !== uuid)),
  };
}

export async function previewRows(handle: RecordHandle, schema: string, table: string) {
  const view =
    schema === "static" || schema === "summary"
      ? handle.name(sqlName(table))
      : handle.name(`${sqlName(schema)}.${sqlName(table)}`);
  const [columns, rows] = await Promise.all([
    handle.serverQuery<{ name: string; type: string }>(
      `SELECT column_name AS name, column_type AS type FROM (DESCRIBE ${view})`,
    ),
    handle.serverQuery<Record<string, unknown>>(`SELECT * FROM ${view} LIMIT ${PREVIEW_ROWS}`),
  ]);
  return { columns, rows };
}

export function useStorePreview(project: string, store: StoreSummary, selected: string) {
  const user = useUserId();
  const key = ["store-preview", user, project, store.name];
  const info = useSWR(
    user ? key : null,
    () => loadRecordInfo(project, store, new AbortController().signal),
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );
  const record = info.data;
  const revision = record?.revisions.find((item) => item.name === record.defaultScenario);
  const tables = Object.entries(record?.views ?? {}).flatMap(([schema, names]) =>
    names.map((table) => ({ schema, table, id: JSON.stringify([schema, table]) })),
  );
  const active = selected ? tables.find((item) => item.id === selected) : tables[0];
  const preview = useSWR(
    user && revision && active
      ? ([
          "store-preview-rows",
          {
            user,
            project,
            store: store.name,
            revision: revision.id,
            schema: active.schema,
            table: active.table,
          },
        ] as const)
      : null,
    ([, { project, store, revision, schema, table }]) =>
      previewRows(new RecordHandle(project, store, revision, new Map()), schema, table),
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );
  return { info, record, revision, tables, active, preview };
}
