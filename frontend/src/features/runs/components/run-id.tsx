// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { LuCheck, LuCopy } from "react-icons/lu";
import { useCopyToClipboard } from "../../project/lib/use-copy-to-clipboard";
import { shortRunId } from "../utils";

/**
 * A run's short id, as its result labels show it, with the full uuid on hover and a button that
 * copies the full uuid, for support and for the search of the run list.
 */
export function RunId({ id }: { id: string }) {
  const { copied, copy } = useCopyToClipboard();
  const label = copied ? "Copied the full run ID" : "Copy the full run ID";

  return (
    <span className="flex items-center gap-1">
      <span className="truncate font-mono" title={id}>
        {shortRunId(id)}
      </span>
      <button
        aria-label={label}
        className="text-surface-400 hover:text-surface-100 hover:bg-surface-700 focus-visible:outline-accent-400 shrink-0 rounded p-0.5 focus-visible:outline-2"
        onClick={() => copy(id)}
        title={label}
        type="button"
      >
        {copied ? (
          <LuCheck size={12} aria-hidden="true" />
        ) : (
          <LuCopy size={12} aria-hidden="true" />
        )}
      </button>
    </span>
  );
}
