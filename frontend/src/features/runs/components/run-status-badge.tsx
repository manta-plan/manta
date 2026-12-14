// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Link, useParams } from "wouter";
import { projectRunHref } from "../../project/lib/project-route";
import { getStatusBadge } from "../status";
import type { CachedFrom, RunStatus } from "../types";

type RunStatusBadgeProps = {
  status: RunStatus;
  cached?: boolean;
  /** The run that computed a cached step's output, which the badge links to. */
  cachedFrom?: CachedFrom | null;
};

export function RunStatusBadge({ status, cached = false, cachedFrom = null }: RunStatusBadgeProps) {
  const { projectId } = useParams<{ projectId: string }>();
  const badge = getStatusBadge(status, cached, cachedFrom);
  const StatusIcon = badge.icon;
  const className = `inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${badge.badgeClassName}`;
  const content = (
    <>
      <StatusIcon className={`size-3.5 ${badge.iconClassName ?? ""}`} aria-hidden="true" />
      {badge.label}
    </>
  );

  if (cached && cachedFrom !== null) {
    return (
      <Link
        className={`${className} focus-visible:outline-accent-400 hover:underline focus-visible:outline-2`}
        href={projectRunHref(projectId, cachedFrom.run_uuid)}
        title={badge.hint ?? undefined}
      >
        {content}
      </Link>
    );
  }

  return (
    <span className={className} title={badge.hint ?? undefined}>
      {content}
    </span>
  );
}
