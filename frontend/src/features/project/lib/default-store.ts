// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { StoreSummary } from "./record-server/api";

// The example data's store that has results, so Analyse has something to show on a project that
// names no store. Names are listed in alphabetical order, which puts "BEL-full-res" first.
export const DEFAULT_STORE = "BEL-pre-aggregated-incl-patches-incl-results";

// The store a project opens: the one it names, else DEFAULT_STORE, else its first.
export function pickStore(stores: StoreSummary[], requested: string | null): string | undefined {
  const names = stores.map((store) => store.name);
  if (requested && names.includes(requested)) return requested;
  return names.includes(DEFAULT_STORE) ? DEFAULT_STORE : names[0];
}
