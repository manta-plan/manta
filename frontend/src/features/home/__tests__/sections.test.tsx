// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { SWRConfig, unstable_serialize } from "swr";
import type { State } from "swr";
import { describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { limitProjectName, projectNameError, type ProjectResponse } from "../api";
import {
  previewRows,
  projectReadyKey,
  projectsKey,
  projectStoresKey,
  useProjectsCache,
} from "../lib/home-data";
import type { ProjectStores } from "../lib/home-data";
import { DEFAULT_STORE } from "../../project/lib/default-store";
import { ProjectStoresList } from "../components/project-info-dialog";
import { Dialog } from "@base-ui/react/dialog";
import { DataCatalogSection, StorePreview } from "../sections/data-catalog-section";
import { RecordHandle } from "../../project/lib/record-server/handle";
import { ProjectsSection } from "../sections/projects-section";

vi.mock("../../auth/session", () => ({
  useSessionUser: () => ({ username: "tester", claims: { sub: "user-a", iss: "test" } }),
}));

const project: ProjectResponse = {
  uuid: "uuid-a",
  name: "My project",
  description: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-02T00:00:00Z",
};

const stores: ProjectStores[] = [
  { project: "uuid-a", stores: [{ name: "example", label: "Example store", description: null }] },
];

const attributed: ProjectStores[] = [
  {
    project: "uuid-a",
    stores: [
      {
        name: "attributed",
        label: "Attributed store",
        description:
          "Built with PyPSA-Eur with this [configuration](https://example.org/config.yaml).",
      },
    ],
  },
];

/** The markup of `section` on its first render, with `cached` as the SWR cache's entries. */
function render(section: ReactNode, cached: [readonly unknown[], unknown][] = []) {
  const cache = new Map<string, State>(
    cached.map(([key, data]) => [unstable_serialize(key), { data }]),
  );
  return renderToString(
    <SWRConfig value={{ provider: () => cache }}>
      <Router ssrPath="/">{section}</Router>
    </SWRConfig>,
  );
}

describe("RenameProjectDrawer", () => {
  it("counts a non-BMP character as one character at both name boundaries", () => {
    const name = "a".repeat(127) + "\u{1F30D}";
    expect(limitProjectName(name)).toBe(name);
    expect(projectNameError(name)).toBeNull();
    expect(projectNameError("ab\u{1F30D}")).toBeNull();
    expect(projectNameError(" a\u{1F30D} ")).toContain("at least 3");
  });

  it("limits editing to 128 characters and rejects longer submissions", () => {
    expect(limitProjectName("a".repeat(129))).toBe("a".repeat(128));
    expect(projectNameError("a".repeat(129))).toContain("at most 128");
  });
});

describe("ProjectsSection", () => {
  it.each(["Croatia & Slovenia future energy plan", "Example project"])(
    "highlights %s in the home tour",
    (name) => {
      const html = render(<ProjectsSection />, [[projectsKey("user-a"), [{ ...project, name }]]]);

      expect(html).toContain('data-tour="example-project"');
    },
  );

  it("shows the skeleton while nothing is cached", () => {
    const html = render(<ProjectsSection />);

    expect(html, "the skeleton stands in for the cards").toContain('aria-label="Loading projects"');
    expect(html, "no empty state before the list has loaded").not.toContain("No projects yet");
  });

  it("reserves one project card while the beta project loads", () => {
    const loading = render(<ProjectsSection />);
    const ready = render(<ProjectsSection />, [[projectsKey("user-a"), [project]]]);
    const cardBody = /class="([^"]*min-h-\[104px\][^"]*)"/g;

    const readyCards = [...ready.matchAll(cardBody)].map((match) => match[1]);
    expect(readyCards).toHaveLength(1);
    expect([...loading.matchAll(cardBody)].map((match) => match[1])).toEqual(readyCards);
  });

  it("keeps a project closed, with a progress bar, until it is prepared", () => {
    const html = render(<ProjectsSection />, [[projectsKey("user-a"), [project]]]);

    expect(html, "the card shows the wait").toContain('role="progressbar"');
    expect(html, "the card is marked busy").toContain('aria-busy="true"');
    expect(html, "the progress is announced as unknown").not.toContain("aria-valuenow");
    expect(html, "a stable region announces the state").toContain("Preparing My project");
    expect(html, "no way into a project that is not prepared").not.toContain(
      'href="/project/uuid-a"',
    );
  });

  it("opens a prepared project", () => {
    const html = render(<ProjectsSection />, [
      [projectsKey("user-a"), [project]],
      [projectReadyKey("user-a", "uuid-a"), true],
    ]);

    expect(html).toContain('href="/project/uuid-a"');
    expect(html, "the bar goes once the project is prepared").not.toContain('role="progressbar"');
  });

  it("lets a project whose preparation failed be opened and retried", () => {
    const cache = new Map<string, State>([
      [unstable_serialize(projectsKey("user-a")), { data: [project] }],
      [unstable_serialize(projectReadyKey("user-a", "uuid-a")), { error: new Error("down") }],
    ]);
    const html = renderToString(
      <SWRConfig value={{ provider: () => cache }}>
        <Router ssrPath="/">
          <ProjectsSection />
        </Router>
      </SWRConfig>,
    );

    expect(html, "a failed warm-up does not lock the project").toContain('href="/project/uuid-a"');
    expect(html).toContain("Retry");
  });

  it("shows the cached projects at once", () => {
    const html = render(<ProjectsSection />, [[projectsKey("user-a"), [project]]]);

    expect(html).toContain("My project");
    expect(html).not.toContain('data-tour="example-project"');
    expect(html, "no skeleton when the list is cached").not.toContain("Loading projects");
  });

  it("does not show another user's cached projects", () => {
    const html = render(<ProjectsSection />, [[projectsKey("user-b"), [project]]]);

    expect(html, "the cache is per user").not.toContain("My project");
  });

  it("shows the empty state for a cached empty list", () => {
    expect(render(<ProjectsSection />, [[projectsKey("user-a"), []]])).toContain("No projects yet");
  });
});

describe("DataCatalogSection", () => {
  it("shows skeleton rows while nothing is cached", () => {
    const html = render(<DataCatalogSection />);

    expect(html, "the table is marked as loading").toContain('aria-label="Loading data stores"');
    expect(html).not.toContain("No data stores yet.");
  });

  it("shows skeleton rows while only the projects are cached", () => {
    const html = render(<DataCatalogSection />, [[projectsKey("user-a"), [project]]]);

    expect(html, "the stores are still loading").toContain('aria-label="Loading data stores"');
  });

  it("waits for the catalogue metadata before selecting a table", () => {
    const store = { ...stores[0].stores[0], projectId: project.uuid, project: project.name };
    const html = render(
      <Dialog.Root open>
        <StorePreview store={store} />
      </Dialog.Root>,
    );

    expect(html).toContain("Loading data…");
    expect(html).not.toContain("<table");
  });

  it("shows the period, time and connection of a catalogue row", () => {
    const key = ["store-preview", "user-a", project.uuid, "example"];
    const store = { ...stores[0].stores[0], projectId: project.uuid, project: project.name };
    const record = {
      defaultScenario: "base",
      revisions: [{ name: "base", id: "revision", label: "Base" }],
      views: { attributes: ["p"] },
    };
    const row = {
      snapshot: { period: 2030, timestep: Date.UTC(2030, 0, 1, 2) },
      connection: { entity: "wind", port: 0 },
      timestep: Date.UTC(2013, 0, 1, 5),
      shape: "x".repeat(10000),
      value: 0,
      missing: null,
      constant: { timestep: null },
    };
    const html = render(
      <Dialog.Root open>
        <StorePreview store={store} />
      </Dialog.Root>,
      [
        [key, record],
        [
          [
            "store-preview-rows",
            {
              user: "user-a",
              project: project.uuid,
              store: "example",
              revision: "revision",
              schema: "attributes",
              table: "p",
            },
          ],
          {
            columns: Object.keys(row).map((name) => ({
              name,
              type: name === "timestep" ? "TIMESTAMP" : "VARCHAR",
            })),
            rows: [row],
          },
        ],
      ],
    );
    expect(html).toContain("2030 · 2030-01-01 02:00");
    expect(html).toContain("wind @ 0");
    expect(html).toContain("2013-01-01 05:00");
    expect(html).toContain("max-w-80 truncate");
    expect(html).toContain(">0</td>");
    expect(html).toContain("NULL");
    expect(html).not.toContain("1970-01-01");
    expect(html).not.toContain("[object Object]");
  });

  it.each([
    ["attributes", 'Rated "capacity"', '"attributes"."Rated ""capacity"""'],
    ["static", "static_float", '"static_float"'],
    ["summary", "attribute_summary", '"attribute_summary"'],
  ])(
    "reads column types and up to 100 rows from %s in the selected revision",
    async (group, table, path) => {
      const handle = new RecordHandle("uuid-a", "example", "revision", new Map());
      const columns = [{ name: "value", type: "DOUBLE" }];
      const rows = [{ value: 0 }];
      const read = vi
        .spyOn(handle, "serverQuery")
        .mockResolvedValueOnce(columns)
        .mockResolvedValueOnce(rows);
      expect(await previewRows(handle, group, table)).toEqual({ columns, rows });
      expect(read).toHaveBeenCalledWith(
        `SELECT column_name AS name, column_type AS type FROM (DESCRIBE ${handle.prefix}.${path})`,
      );
      expect(read).toHaveBeenCalledWith(`SELECT * FROM ${handle.prefix}.${path} LIMIT 100`);
    },
  );

  it("shows the cached stores at once, under their project's name", () => {
    const html = render(<DataCatalogSection />, [
      [projectsKey("user-a"), [project]],
      [projectStoresKey("user-a", ["uuid-a"]), stores],
    ]);

    expect(html).toContain("Example store");
    expect(html).toContain("View data in Example store for My project");
    expect(html).toContain("My project");
    expect(html, "no skeleton when the stores are cached").not.toContain("Loading data stores");
  });

  it("shows a description's links as links, and its plain text as the tooltip", () => {
    const html = render(<DataCatalogSection />, [
      [projectsKey("user-a"), [project]],
      [projectStoresKey("user-a", ["uuid-a"]), attributed],
    ]);

    expect(html).toContain(
      '<a href="https://example.org/config.yaml" target="_blank" rel="noopener noreferrer"',
    );
    expect(html, "the tooltip has no Markdown syntax").toContain(
      'title="Built with PyPSA-Eur with this configuration."',
    );
    expect(html, "no Markdown syntax is shown").not.toContain("](");
  });
});

describe("ProjectStoresList", () => {
  it("lists the project's stores with their linked descriptions", () => {
    const html = render(<ProjectStoresList project="uuid-a" />, [
      [projectsKey("user-a"), [project]],
      [projectStoresKey("user-a", ["uuid-a"]), attributed],
    ]);

    expect(html).toContain("Attributed store");
    expect(html).toContain("attributed");
    expect(html).toContain('href="https://example.org/config.yaml"');
  });

  it("shows only the asked project's stores", () => {
    const other = { ...project, uuid: "uuid-b", name: "Other project" };
    const html = render(<ProjectStoresList project="uuid-b" />, [
      [projectsKey("user-a"), [project, other]],
      [
        projectStoresKey("user-a", ["uuid-a", "uuid-b"]),
        [...attributed, { project: "uuid-b", stores: [] }],
      ],
    ]);

    expect(html, "another project's stores stay out").not.toContain("Attributed store");
    expect(html).toContain("This project has no data stores yet.");
  });

  it("shows only the store the project opens, out of the stores copied into it", () => {
    const html = render(<ProjectStoresList project="uuid-a" />, [
      [projectsKey("user-a"), [project]],
      [
        projectStoresKey("user-a", ["uuid-a"]),
        [
          {
            project: "uuid-a",
            stores: [
              {
                name: "HRV-SVN-aggregated",
                label: "Croatia and Slovenia, aggregated",
                description: null,
              },
              {
                name: DEFAULT_STORE,
                label: "Croatia and Slovenia, full resolution, with results",
                description: "Processed by the Manta team.",
              },
              { name: "model-energy", label: "model.energy example", description: null },
            ],
          },
        ],
      ],
    ]);

    expect(html).toContain(DEFAULT_STORE);
    expect(html).toContain("Processed by the Manta team.");
    expect(html, "a store the project does not open stays out").not.toContain("HRV-SVN-aggregated");
    expect(html, "a store the project does not open stays out").not.toContain("model-energy");
  });

  it("shows a loading note while the stores are not cached", () => {
    const html = render(<ProjectStoresList project="uuid-a" />, [
      [projectsKey("user-a"), [project]],
    ]);

    expect(html).toContain("Loading data stores");
  });
});

describe("project cache updates", () => {
  function getActions(config: React.ComponentProps<typeof SWRConfig>["value"]) {
    let actions!: ReturnType<typeof useProjectsCache>;
    function Consumer() {
      actions = useProjectsCache();
      return null;
    }
    renderToString(
      <SWRConfig value={config}>
        <Consumer />
      </SWRConfig>,
    );
    return actions;
  }

  it("asks SWR to revalidate the signed-in user's project list after creation", () => {
    const mutate = vi.fn();
    const config = { revalidateOnFocus: false, mutate };
    getActions(config).refresh();
    expect(mutate.mock.calls).toEqual([[projectsKey("user-a")]]);
  });

  const other = { ...project, uuid: "uuid-b", name: "Other project" };

  it("replaces the cached project on rename even without a cached list", async () => {
    const key = unstable_serialize(["project", "user-a", project.uuid]);
    const otherKey = unstable_serialize(["project", "user-b", project.uuid]);
    const cache = new Map<string, State>([
      [key, { data: project }],
      [otherKey, { data: project }],
    ]);
    const renamed = { ...project, name: "Renamed project" };
    getActions({ provider: () => cache }).replace(renamed);
    await vi.waitFor(() => expect(cache.get(key)?.data).toEqual(renamed));
    expect(cache.get(otherKey)?.data).toEqual(project);
  });

  it.each(["rename", "delete"] as const)("updates the cached list after %s", async (operation) => {
    const key = unstable_serialize(projectsKey("user-a"));
    const original = [project, other];
    const cache = new Map<string, State>([[key, { data: original }]]);
    const actions = getActions({ provider: () => cache });
    const renamed = { ...project, name: "Renamed project" };

    if (operation === "rename") actions.replace(renamed);
    else actions.remove(project.uuid);

    await vi.waitFor(() => {
      expect(cache.get(key)?.data).toEqual(operation === "rename" ? [renamed, other] : [other]);
    });
  });
});
