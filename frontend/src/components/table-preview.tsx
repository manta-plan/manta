// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { ReactNode } from "react";

export const PREVIEW_ROWS = 100;

function formatCell(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "number")
    return Math.abs(value) >= 1000 || Number.isInteger(value)
      ? value.toLocaleString(undefined, { maximumFractionDigits: 2 })
      : value.toLocaleString(undefined, { maximumSignificantDigits: 4 });
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (record.timestep != null) {
      const date = new Date(Number(record.timestep));
      if (Number.isFinite(date.getTime())) {
        const time = date.toISOString().slice(0, 16).replace("T", " ");
        return "period" in record ? `${String(record.period)} · ${time}` : time;
      }
    }
    if ("entity" in record && "bus" in record)
      return `${String(record.entity)} @ ${String(record.bus)}`;
    return JSON.stringify(value);
  }
  return String(value);
}

export function TablePreview({
  columns,
  rows,
  nullValue = "—",
}: {
  columns: string[];
  rows: Record<string, unknown>[];
  nullValue?: ReactNode;
}) {
  return (
    <table className="w-full text-[12px] tabular-nums">
      <thead className="bg-surface-800 sticky top-0">
        <tr>
          {columns.map((column) => (
            <th
              key={column}
              className="border-surface-600 text-surface-300 border-b px-2 py-1 text-left font-mono font-medium"
            >
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <tr key={index} className="border-surface-700/60 border-b last:border-0">
            {columns.map((column) => (
              <td
                key={column}
                className={`px-2 py-0.5 whitespace-nowrap ${typeof row[column] === "number" ? "text-surface-100 text-right" : "text-surface-200"}`}
              >
                {row[column] === null ? nullValue : formatCell(row[column])}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
