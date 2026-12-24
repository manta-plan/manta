// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import type { TableColumn } from "./columns";

// Hidden columns, remembered by header across levels in this browser.

const STORAGE_KEY = "level-table-hidden-columns";
const INPUTS_KEY = "level-table-visible-inspect-inputs";

function readHeaders(key: string): string[] {
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? "[]") as unknown;
    return Array.isArray(stored)
      ? stored
          .filter((item): item is string => typeof item === "string")
          .map((header) => (header === "Optimised" ? "Optimised capacity" : header))
      : [];
  } catch {
    return [];
  }
}

function writeHeaders(key: string, headers: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(headers));
  } catch {
    // Storage off (a private window): the choice lasts this session.
  }
}

export function columnVisibility<R>(
  columns: TableColumn<R>[],
  saved: string[],
  visibleInputs: string[],
) {
  const inputs = new Set(
    columns.filter((column) => column.source === "input").map((column) => column.header),
  );
  const hidden = new Set(saved);
  for (const header of inputs) {
    if (visibleInputs.includes(header)) hidden.delete(header);
    else hidden.add(header);
  }
  function preferences(next: string[]) {
    const regular = next.filter((header) => !inputs.has(header));
    const visible = new Set(visibleInputs);
    for (const header of inputs) {
      if (saved.includes(header)) regular.push(header);
      if (next.includes(header)) visible.delete(header);
      else visible.add(header);
    }
    return { saved: regular, visibleInputs: [...visible] };
  }
  return { hidden, preferences };
}

export function useStoredHeaders(key: string) {
  const [headers, setHeaders] = useState(() => readHeaders(key));
  function save(next: string[]) {
    setHeaders(next);
    writeHeaders(key, next);
  }
  return [headers, save] as const;
}

export function useHiddenColumns<R>(columns: TableColumn<R>[]) {
  const [saved, setSaved] = useStoredHeaders(STORAGE_KEY);
  const [visibleInputs, setVisibleInputs] = useStoredHeaders(INPUTS_KEY);
  const { hidden, preferences } = columnVisibility(columns, saved, visibleInputs);
  function setHidden(next: string[]) {
    const updated = preferences(next);
    setSaved(updated.saved);
    setVisibleInputs(updated.visibleInputs);
  }
  return { hidden, setHidden };
}
