// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";
import { listStores } from "./record-server/api";
import type { StoreSummary } from "./record-server/api";

// A project's data stores, read from the backend when the project changes.
export function useProjectStores(project: string | null): {
  stores: StoreSummary[] | null;
  error: string | null;
} {
  const [state, setState] = useState<{
    project: string | null;
    stores: StoreSummary[] | null;
    error: string | null;
  }>({ project: null, stores: null, error: null });
  useEffect(() => {
    if (!project) return;
    let cancelled = false;
    listStores(project)
      .then((stores) => !cancelled && setState({ project, stores, error: null }))
      .catch(
        (error: unknown) =>
          !cancelled &&
          setState({
            project,
            stores: null,
            error: error instanceof Error ? error.message : String(error),
          }),
      );
    return () => {
      cancelled = true;
    };
  }, [project]);
  return state.project === project
    ? { stores: state.stores, error: state.error }
    : { stores: null, error: null };
}
