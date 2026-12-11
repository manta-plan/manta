// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { LuLoaderCircle } from "react-icons/lu";
import { describeCall } from "../lib/record-server/progress";
import type { ProgressCall } from "../lib/record-server/progress";

/**
 * The step of the oldest call in flight, once a session start reports its first step, with how many others run beside it; nothing when none
 * does. A counting step also draws a thin bar.
 */
export function ProgressIndicator({ calls }: { calls: readonly ProgressCall[] }) {
  const [first, ...others] = calls.filter((call) => call.kind !== "session" || call.step !== null);
  if (!first) return null;
  const fraction =
    first.kind === "registration" && first.done !== null && first.total
      ? Math.min(1, first.done / first.total)
      : null;

  return (
    <div role="status" className="flex min-w-0 items-center gap-1" data-testid="progress">
      <LuLoaderCircle size={11} className="shrink-0 animate-spin" />
      <span className="truncate">
        {describeCall(first)}
        {others.length > 0 ? ` (+${others.length})` : ""}
      </span>
      {fraction !== null && (
        <span className="bg-surface-600 block h-0.5 w-16 shrink-0 overflow-hidden rounded">
          <span className="bg-ok-500 block h-full" style={{ width: `${fraction * 100}%` }} />
        </span>
      )}
      <span className="text-surface-600">|</span>
    </div>
  );
}
