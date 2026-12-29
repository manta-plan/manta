import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DashboardGrid } from "../dashboard-grid";
import { builtInDashboardById } from "../../data/dashboards";

vi.mock("../../lib/library-drag", () => ({ useLibraryDragging: () => false }));

describe("DashboardGrid", () => {
  it.each([true, false])(
    "keeps the filters on one opaque background outside layout editing (%s)",
    (isEditing) => {
      const items = builtInDashboardById("energy-system")!.tabs[0].items.slice(0, 3);
      const html = renderToStaticMarkup(
        <DashboardGrid
          items={items}
          isEditing={isEditing}
          insertBeforeId={null}
          renderItem={(item) => item.id}
          onResize={vi.fn()}
          onRemove={vi.fn()}
          onMove={vi.fn()}
          onInsert={vi.fn()}
          onChooseFromLibrary={vi.fn()}
        />,
      );
      expect(html.match(/bg-surface-900 sticky top-0/g) ?? []).toHaveLength(isEditing ? 0 : 1);
      expect(html.match(/role="listitem"/g)).toHaveLength(3);
    },
  );
});
