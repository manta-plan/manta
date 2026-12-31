// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { LuDatabase, LuFolder, LuKeyRound } from "react-icons/lu";
import type { ComponentType } from "react";
import type { IconType } from "react-icons";
import { useMcpAccess } from "./lib/home-data";
import { AccessTokensSection } from "./sections/access-tokens-section";
import { ProjectsSection } from "./sections/projects-section";
import { DataCatalogSection } from "./sections/data-catalog-section";

export type HomeRouteId = "projects" | "data" | "access-tokens";

export interface HomeRouteDefinition {
  id: HomeRouteId;
  path: string;
  label: string;
  icon: IconType;
  Component: ComponentType;
  /** Offered only to a user who can connect an assistant (`useMcpAccess`). */
  requiresMcp?: boolean;
}

export const HOME_ROUTES: HomeRouteDefinition[] = [
  { id: "projects", path: "/", label: "Projects", icon: LuFolder, Component: ProjectsSection },
  {
    id: "data",
    path: "/data",
    label: "Data Catalogue",
    icon: LuDatabase,
    Component: DataCatalogSection,
  },
  {
    id: "access-tokens",
    path: "/access-tokens",
    label: "Access tokens",
    icon: LuKeyRound,
    Component: AccessTokensSection,
    requiresMcp: true,
  },
];

export function getHomeRoute(path: string) {
  return HOME_ROUTES.find((route) => route.path === path) ?? HOME_ROUTES[0];
}

/** The sections the side menu lists for the signed-in user. */
export function useHomeRoutes() {
  const mcpAccess = useMcpAccess();
  return HOME_ROUTES.filter((route) => !route.requiresMcp || mcpAccess === "available");
}
