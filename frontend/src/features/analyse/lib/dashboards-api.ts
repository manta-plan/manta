// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { deleteRequest, getJson, putJson } from "../../../api/manta";
import type { Dashboard } from "../data/dashboards";
import type { SavedWidget } from "./widget-library";

interface DashboardRecord {
  uuid: string;
  name: string;
  content: Omit<Dashboard, "id" | "name">;
  version: number;
}

interface SavedWidgetRecord {
  uuid: string;
  title: string;
  content: Omit<SavedWidget, "id" | "title">;
}

/** A dashboard as the backend keeps it, with the version the next save has to quote. */
export interface LoadedDashboard {
  dashboard: Dashboard;
  version: number;
}

const base = (projectId: string) => `/v1/projects/${projectId}`;

function dashboardOf(record: DashboardRecord): LoadedDashboard {
  return {
    dashboard: { ...record.content, id: record.uuid, name: record.name },
    version: record.version,
  };
}

export async function listDashboards(projectId: string): Promise<LoadedDashboard[]> {
  const { items } = await getJson<{ items: DashboardRecord[] }>(`${base(projectId)}/dashboards`);
  return items.map(dashboardOf);
}

export async function getDashboard(projectId: string, id: string): Promise<LoadedDashboard> {
  return dashboardOf(await getJson<DashboardRecord>(`${base(projectId)}/dashboards/${id}`));
}

/** Creates the dashboard (`version` null) or replaces it, which the backend refuses with a 409 when `version` is stale. */
export async function putDashboard(
  projectId: string,
  dashboard: Dashboard,
  version: number | null,
): Promise<number> {
  const { id, name, ...content } = dashboard;
  const record = await putJson<DashboardRecord>(`${base(projectId)}/dashboards/${id}`, {
    name,
    content,
    version,
  });
  return record.version;
}

export function deleteDashboard(projectId: string, id: string): Promise<void> {
  return deleteRequest(`${base(projectId)}/dashboards/${id}`);
}

export async function listSavedWidgets(projectId: string): Promise<SavedWidget[]> {
  const { items } = await getJson<{ items: SavedWidgetRecord[] }>(
    `${base(projectId)}/saved-widgets`,
  );
  return items.map((record) => ({ ...record.content, id: record.uuid, title: record.title }));
}

export async function putSavedWidget(projectId: string, widget: SavedWidget): Promise<void> {
  const { id, title, ...content } = widget;
  await putJson(`${base(projectId)}/saved-widgets/${id}`, { title, content });
}

export function deleteSavedWidget(projectId: string, id: string): Promise<void> {
  return deleteRequest(`${base(projectId)}/saved-widgets/${id}`);
}
