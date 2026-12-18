// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useCarrierRoles } from "../analyse/lib/carrier-roles";
import { useShownData, type ShownData } from "../project/lib/record-data";
import { useProjectStore } from "../project/store/project-store";
import { scopeKey, type LevelQueryScope, type QueryContext } from "./level-sql";

/**
 * Something read at `scope` from the shown scenario or result, as useShownData
 * reads it: `args` says which, and a null `scope` or `args` skips. The scope and
 * the project's carrier roles are part of the cache key, so `read` may use all
 * of its context.
 */
export function useLevelData<T>(
  name: string,
  scope: LevelQueryScope | null,
  args: readonly unknown[] | null,
  read: (context: QueryContext) => Promise<T>,
): ShownData<T> {
  const roles = useCarrierRoles(useProjectStore((s) => s.record?.handle.project ?? null));
  return useShownData(name, scope && args ? [scopeKey(scope), ...args, roles] : null, (handle) =>
    read({ handle, scope: scope!, roles }),
  );
}
