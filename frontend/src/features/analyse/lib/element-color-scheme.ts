// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useAppStore } from "../../home/store";

export type ColorScheme = "light" | "dark";

/** The scheme an element's charts and maps draw in: the app's. */
export function useElementColorScheme(): ColorScheme {
  return useAppStore((s) => s.theme);
}
