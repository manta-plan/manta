// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Redirect, useLocation } from "wouter";
import { LinesSkeleton } from "../components/element-states";
import { HomeLayout } from "../features/home/components/home-layout";
import { HomeSectionFrame } from "../features/home/components/home-primitives";
import { useMcpAccess } from "../features/home/lib/home-data";
import { getHomeRoute } from "../features/home/routes";

// The landing page after sign in: a sidebar of sections (projects, data
// catalog, access tokens) around the active section. A section the user cannot
// have redirects to the first one, as an unknown path does.
export function HomePage() {
  const [location] = useLocation();
  const { Component: ActiveSection, requiresMcp } = getHomeRoute(location);
  const mcpAccess = useMcpAccess();

  if (requiresMcp && mcpAccess === "unavailable") return <Redirect to="/" replace />;

  return (
    <HomeLayout>
      {requiresMcp && mcpAccess === "loading" ? (
        <HomeSectionFrame>
          <LinesSkeleton />
        </HomeSectionFrame>
      ) : (
        <ActiveSection />
      )}
    </HomeLayout>
  );
}
