// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { LuCheck, LuCopy } from "react-icons/lu";
import { useCopyToClipboard } from "../../project/lib/use-copy-to-clipboard";
import { shortRunId } from "../utils";

/**
 * A run's id in short (`shortRunId`), as the run's results are named on Inspect and Analyse,
 * with a button that copies the whole uuid.
 */
export function RunId({ uuid }: { uuid: string }) {
  const { copied, copy } = useCopyToClipboard();
  const label = copied ? "Copied the full run ID" : "Copy the full run ID";
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="font-mono" title={uuid}>
        {shortRunId(uuid)}
      </span>
      <button
        type="button"
        title={label}
        aria-label={label}
        onClick={() => copy(uuid)}
        className="text-surface-400 hover:text-surface-100 focus-visible:ring-accent-500 shrink-0 cursor-pointer rounded p-0.5 outline-none focus-visible:ring-1"
      >
        {copied ? <LuCheck size={12} /> : <LuCopy size={12} />}
      </button>
    </span>
  );
}
