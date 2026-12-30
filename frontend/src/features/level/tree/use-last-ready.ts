// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import type { ShownData } from "../../project/lib/record-data";

/**
 * The read's data, or the last data it had while newer loads (another
 * period): the tree keeps its rows and open folders instead of blinking to
 * a skeleton. Null until the first read arrives.
 */
export function useLastReady<T>(state: ShownData<T>): T | null {
  const [last, setLast] = useState<T | null>(null);
  const ready = state.status === "ready" ? state.data : null;
  // Derived state, set during render (React's documented pattern).
  const current = state.status === "error" ? null : (ready ?? last);
  if (current !== last) setLast(current);
  return current;
}
