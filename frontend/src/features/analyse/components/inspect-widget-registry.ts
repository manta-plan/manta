// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { createElement, type ComponentType } from "react";
import { BUILT_IN_WIDGET_SPECS } from "../lib/built-in-widget-specs";
import { DIFFERENCE_WIDGET_ID } from "../lib/difference-options";
import { BuiltInWidget } from "./built-in-widget";

export interface PresetWidget {
  label: string;
  component: ComponentType<{ resultName: string }>;
}

const widgetOf = (widgetId: string, label: string): [string, PresetWidget] => [
  widgetId,
  {
    label,
    component: ({ resultName }) => createElement(BuiltInWidget, { widgetId, resultName }),
  },
];

// Every built-in widget, by id: its spec drawn by BuiltInWidget, and the difference between runs.
export const PRESET_WIDGETS: Record<string, PresetWidget> = Object.fromEntries([
  ...Object.entries(BUILT_IN_WIDGET_SPECS).map(([widgetId, spec]) =>
    widgetOf(widgetId, spec.label),
  ),
  widgetOf(DIFFERENCE_WIDGET_ID, "Difference between runs"),
]);
