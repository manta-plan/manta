// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";
import { easedProgress } from "../lib/eased-progress";

const TICK_MS = 250;

/**
 * A bar that stands for a wait of unknown length. The registration reports no progress, so the
 * bar eases toward CEILING and the caller removes it when the wait is over.
 */
export function PrepareProgress({ label }: { label: string }) {
  const [ticks, setTicks] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTicks((count) => count + 1), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  const percent = Math.round(easedProgress(ticks));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className="bg-surface-700 h-1 w-full overflow-hidden rounded-full"
    >
      <div
        className="bg-accent-500 h-full rounded-full transition-[width] duration-300 ease-out motion-reduce:transition-none"
        style={{ width: `${percent}%` }}
      />
    </div>
  );
}
