// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useColumnResize, type ColumnResize } from "./use-column-resize";

/** The handle on the right edge of a column's header, which must be `relative`; it fills the header's right padding. */
export function ColumnResizer({ name, ...resize }: ColumnResize & { name: string }) {
  const handle = useColumnResize(resize);
  return (
    <div
      role="separator"
      aria-label={`Resize column ${name}`}
      aria-orientation="vertical"
      title={`Drag to change the width of ${name}. Double-click or press Enter for its automatic width.`}
      tabIndex={0}
      {...handle}
      className="hover:before:bg-accent-500 focus-visible:before:bg-accent-500 active:before:bg-accent-500 absolute inset-y-0 right-0 z-10 w-3 cursor-col-resize touch-none outline-none select-none before:absolute before:inset-y-0 before:right-0 before:w-0.5 before:transition-colors"
    />
  );
}
