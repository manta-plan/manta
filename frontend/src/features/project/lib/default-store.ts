// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { StoreSummary } from "./record-server/api";

// The full-resolution model that the app's playbook runs on, with the results of the example
// run, opened on a project that names no store. Names are listed in alphabetical order, which
// puts "BEL-pre-aggregated" first.
export const DEFAULT_STORE = "HRV-SVN-full-res-incl-results";

// The store a project opens: the one it names, else DEFAULT_STORE, else its first.
export function pickStore(stores: StoreSummary[], requested: string | null): string | undefined {
  const names = stores.map((store) => store.name);
  if (requested && names.includes(requested)) return requested;
  return names.includes(DEFAULT_STORE) ? DEFAULT_STORE : names[0];
}
