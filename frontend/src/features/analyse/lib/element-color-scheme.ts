// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useAppStore } from "../../home/store";

export type ColorScheme = "light" | "dark";

/** The scheme a widget's charts and maps draw in: the app's. */
export function useWidgetColorScheme(): ColorScheme {
  return useAppStore((s) => s.theme);
}
