// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { streamChatReply, useChatStatus } from "../../../chat/api";
import { ChatProvider } from "../ai-chat-view";
import { useProjectStore } from "../../store/project-store";
import { renderToString } from "react-dom/server";
import { memoryLocation } from "wouter/memory-location";
import { Route, Router } from "wouter";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NO_PERIOD } from "../../../level/level-sql";
import { usePeriods, writeBuildPeriodToUrl } from "../../../level/periods";
import { ProjectLayout } from "../project-layout";

vi.mock("../header", () => ({ Header: () => null }));
vi.mock("../footer", () => ({ Footer: () => null }));
vi.mock("../sidebar", () => ({ Sidebar: () => null }));
vi.mock("../rai-mascot", () => ({ RaiAnimated: () => null, RaiMascot: () => null }));
vi.mock("../../../chat/api", () => ({ streamChatReply: vi.fn(), useChatStatus: vi.fn() }));
vi.mock("../../../analyse/components/analyse-sidebar", () => ({ AnalyseSidebar: () => null }));
vi.mock("../../../level/scenarios/scenario-change-drawer", () => ({
  ScenarioChangeDrawer: () => null,
}));
vi.mock("../../../level/scenarios/scenario-dialogs", () => ({ ScenarioDialogs: () => null }));
vi.mock("../../lib/record-data", () => ({
  useShownHandle: () => ({ handle: { project: "p", revision: "r" }, isResult: true }),
  useShownData: () => ({ status: "ready", data: [{ period: "2030" }, { period: "2050" }] }),
}));

describe("Build period in the address", () => {
  afterEach(() => vi.unstubAllGlobals());

  function Period() {
    return usePeriods().period;
  }

  function shownPeriod(path: string) {
    return renderToString(
      <Router ssrPath={path}>
        <Route path="/project/:projectId/:tab/:detailId?">
          <Period />
        </Route>
      </Router>,
    );
  }

  it("restores the chosen period on reload without changing the scenario or history entry", () => {
    const location = new URL(
      "https://manta.test/project/p/build/component:Generator?scenario=a%2Fb",
    );
    const history = {
      state: { id: 1 },
      replaceState: vi.fn<(state: unknown, title: string, url: URL) => void>(),
    };
    vi.stubGlobal("window", { location, history });
    writeBuildPeriodToUrl("2050");
    const [state, , url] = history.replaceState.mock.calls[0];
    expect(state).toBe(history.state);
    expect(url.searchParams.get("scenario")).toBe("a/b");
    expect(shownPeriod(url.pathname + url.search)).toBe("2050");
  });

  it("removes a stale period without changing the scenario on a record without periods", () => {
    const location = new URL("https://manta.test/project/p/build?scenario=a%2Fb&period=2050");
    const history = { state: { id: 1 }, replaceState: vi.fn() };
    vi.stubGlobal("window", { location, history });

    writeBuildPeriodToUrl(NO_PERIOD);

    expect(history.replaceState).toHaveBeenCalledWith(
      history.state,
      "",
      new URL("https://manta.test/project/p/build?scenario=a%2Fb"),
    );
  });

  it("uses only available Build periods from the current project's address", () => {
    expect(shownPeriod("/project/p/build?period=2090")).toBe("2030");
    expect(shownPeriod("/project/p/inspect?period=2050")).toBe("2030");
    expect(shownPeriod("/project/other/build?period=2050")).toBe("");
  });
});

describe("ProjectLayout", () => {
  it("keeps the answer without asking again when the chat reopens in another project", async () => {
    const browser = new Window();
    vi.stubGlobal("window", browser);
    vi.stubGlobal("document", browser.document);
    vi.stubGlobal("requestAnimationFrame", browser.requestAnimationFrame.bind(browser));
    vi.stubGlobal("cancelAnimationFrame", browser.cancelAnimationFrame.bind(browser));
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    const root = createRoot(container);
    const initial = useProjectStore.getState();
    useProjectStore.setState({ loadProjectDrafts: vi.fn(), loadProjectDashboards: vi.fn() });
    vi.mocked(useChatStatus).mockReturnValue({
      status: {
        enabled: true,
        model: "test",
        max_messages: 12,
        max_message_chars: 2000,
        max_history_chars: 6000,
        daily_message_limit: 20,
        messages_used_today: 0,
      },
      isLoading: false,
      hasFailed: false,
      refresh: vi.fn(async () => undefined),
    });
    vi.mocked(streamChatReply).mockImplementation(async function* () {
      yield { type: "text_delta", text: "The solver stopped." };
      yield { type: "done", finish_reason: "stop" };
    });
    const visit = (project: string | null) =>
      act(async () => {
        root.render(
          <ChatProvider userId="user">
            {project && (
              <Router hook={memoryLocation({ path: `/project/${project}/run` }).hook}>
                <Route path="/project/:projectId/run">
                  <ProjectLayout>content</ProjectLayout>
                </Route>
              </Router>
            )}
          </ChatProvider>,
        );
      });
    try {
      await visit("first");
      await act(async () => {
        initial.openAiChat({ run: { id: "run", name: "Run" }, question: "Why did this fail?" });
      });
      expect(container.textContent).toContain("The solver stopped.");
      await visit(null);
      await visit("second");
      expect(streamChatReply).toHaveBeenCalledTimes(1);
      await act(async () => initial.toggleUtilityDrawer("ai-chat"));
      expect(container.textContent).toContain("The solver stopped.");
      expect(streamChatReply).toHaveBeenCalledTimes(1);
    } finally {
      act(() => root.unmount());
      useProjectStore.setState(initial);
      vi.unstubAllGlobals();
      await browser.close();
    }
  });

  it("clips the main area instead of hiding its overflow", () => {
    const html = renderToString(
      <Router ssrPath="/project/p/build">
        <ProjectLayout>content</ProjectLayout>
      </Router>,
    );
    const main = html.match(/<main[^>]*>/)?.[0] ?? "";
    expect(
      main,
      "the workspace must clip overflowing content before it reaches the docked drawer",
    ).toContain("overflow-clip");
    expect(
      main,
      "overflow-hidden leaves main scrollable by a tour's scroll-into-view, hiding its left edge under the sidebar",
    ).not.toContain("overflow-hidden");
    expect(
      main,
      "a clipped flex item no longer shrinks below its content unless min-w-0 says so, and would widen past the viewport",
    ).toContain("min-w-0");
  });

  it.each(["build", "inspect", "run", "analyse"])("lays out the drawer alongside %s", (tab) => {
    const html = renderToString(
      <Router ssrPath={`/project/p/${tab}`}>
        <ProjectLayout>charts</ProjectLayout>
      </Router>,
    );
    expect(html).toContain("charts</main><aside");
  });
});
