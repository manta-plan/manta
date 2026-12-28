import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DashboardGrid } from "../dashboard-grid";
import { builtInDashboardById } from "../../data/dashboards";

vi.mock("../../lib/library-drag", () => ({ useLibraryDragging: () => false }));

describe("DashboardGrid", () => {
  it.each([true, false])(
    "pins the Energy balance filters together only for built-ins (%s)",
    (builtIn) => {
      const items = builtInDashboardById("energy-system")!.tabs[0].items.slice(0, 3);
      const html = renderToStaticMarkup(
        <DashboardGrid
          items={items}
          groupFilters={builtIn}
          isEditing={false}
          insertBeforeId={null}
          renderItem={(item) => item.id}
          onResize={vi.fn()}
          onRemove={vi.fn()}
          onMove={vi.fn()}
          onInsert={vi.fn()}
          onChooseFromLibrary={vi.fn()}
        />,
      );
      expect(html.match(/sticky top-0/g)).toHaveLength(builtIn ? 1 : 2);
      expect(html.match(/role="listitem"/g)).toHaveLength(3);
    },
  );
});
