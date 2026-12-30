import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DashboardGrid } from "../dashboard-grid";
import { builtInDashboardById } from "../../data/dashboards";

vi.mock("../../lib/library-drag", () => ({ useLibraryDragging: () => false }));

describe("DashboardGrid", () => {
  it.each([
    { isEditing: true, widths: [6, 6], pinned: false },
    { isEditing: false, widths: [6, 6], pinned: true },
    { isEditing: false, widths: [4, 2], pinned: false },
    { isEditing: false, widths: [12, 12], pinned: true },
  ])(
    "keeps the filters on one opaque background outside layout editing (%s)",
    ({ isEditing, widths, pinned }) => {
      const items = builtInDashboardById("energy-system")!.tabs[0].items.slice(0, 3);
      const html = renderToStaticMarkup(
        <DashboardGrid
          items={items.map((item, index) => ({ ...item, cols: widths[index] ?? 6 }))}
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
      expect(html.match(/bg-surface-900 sticky top-0/g) ?? []).toHaveLength(pinned ? 1 : 0);
      if (pinned) expect(html).toMatch(/max-h-\[.*?vh\].*overflow-y-auto/);
      expect(html.match(/role="listitem"/g)).toHaveLength(3);
    },
  );
});
