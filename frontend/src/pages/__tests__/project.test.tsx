import { renderToString } from "react-dom/server";
import { SWRConfig, unstable_serialize, type State } from "swr";
import { Route, Router } from "wouter";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../api/manta";
import { ProjectPage } from "../project";
import type { ProjectResponse } from "../../features/home/api";

vi.mock("../../features/auth/session", () => ({
  useSessionUser: () => ({ claims: { sub: "user-a", iss: "test" } }),
}));
vi.mock("../../features/analyse/components/analyse-overview", () => ({
  AnalyseOverview: () => null,
}));
vi.mock("../../features/analyse/components/dashboard-workspace", () => ({
  DashboardWorkspace: () => null,
}));
vi.mock("../../features/analyse/components/data-workspace", () => ({ DataWorkspace: () => null }));
vi.mock("../../features/level/record-pages", () => ({ RecordPages: () => null }));
vi.mock("../../features/runs/components/runs-view", () => ({ RunsView: () => null }));
vi.mock("../../features/project/components/project-layout", () => ({
  ProjectLayout: () => "Project workspace",
}));

describe("ProjectPage", () => {
  function renderProject(state: State<ProjectResponse>) {
    const key = unstable_serialize(["project", "user-a", "p"]);
    const cache = new Map([[key, state]]);
    return renderToString(
      <SWRConfig value={{ provider: () => cache }}>
        <Router ssrPath="/project/p/run">
          <Route path="/project/:projectId/:tab">
            <ProjectPage />
          </Route>
        </Router>
      </SWRConfig>,
    );
  }

  it("waits for the initial project request before opening the workspace", () => {
    const html = renderProject({});
    expect(html).toContain("Loading project");
    expect(html).not.toContain("Project workspace");
  });

  it("links back to Projects without offering a retry for a missing project", () => {
    const html = renderProject({ error: new ApiError(404, "Not found") });
    expect(html).toContain("Project not found");
    expect(html).toContain('href="/"');
    expect(html).toContain("Back to Projects");
    expect(html).not.toContain("Try again");
  });

  it("offers a retry when the initial project request fails", () => {
    const html = renderProject({ error: new ApiError(503, "Unavailable") });
    expect(html).toContain("Couldn’t load the project");
    expect(html).toContain("Try again</button>");
    expect(html).toContain('href="/"');
  });

  it("keeps the workspace open when refreshing the cached project fails", () => {
    const html = renderProject({
      data: {
        uuid: "p",
        name: "My project",
        description: null,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-02T00:00:00Z",
      },
      error: new ApiError(503, "Unavailable"),
    });
    expect(html).toContain("Project workspace");
    expect(html).not.toContain("Try again");
  });
});
