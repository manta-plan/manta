// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { createElement, type ComponentType } from "react";
import { BUILT_IN_ELEMENT_SPECS } from "../lib/built-in-element-specs";
import { DIFFERENCE_ELEMENT_ID } from "../lib/difference-options";
import { BuiltInElement } from "./built-in-element";

export interface PresetElement {
  label: string;
  component: ComponentType<{ resultName: string }>;
}

const elementOf = (elementId: string, label: string): [string, PresetElement] => [
  elementId,
  {
    label,
    component: ({ resultName }) => createElement(BuiltInElement, { elementId, resultName }),
  },
];

// Every built-in element, by id: its spec drawn by BuiltInElement, and the difference between runs.
export const PRESET_ELEMENTS: Record<string, PresetElement> = Object.fromEntries([
  ...Object.entries(BUILT_IN_ELEMENT_SPECS).map(([elementId, spec]) =>
    elementOf(elementId, spec.label),
  ),
  elementOf(DIFFERENCE_ELEMENT_ID, "Difference between runs"),
]);
