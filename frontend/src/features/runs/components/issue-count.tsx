// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

/** How many issues are inside something closed; nothing when there are none. */
export function IssueCount({ count, className = "" }: { count: number; className?: string }) {
  return count === 0 ? null : (
    <span className={`shrink-0 text-[11px] font-medium text-red-300 ${className}`}>
      {count === 1 ? "1 issue" : `${count} issues`}
    </span>
  );
}
