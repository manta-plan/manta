// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { DialogSupportActions } from "../../../components/dialog-support-actions";
import { Dialog } from "@base-ui/react/dialog";
import { useMemo, useState } from "react";
import type { Dashboard } from "../data/dashboards";
import { plural } from "../../level/tiles/format";
import { defaultFreezeName, freezeSummary } from "../lib/freeze";
import { useRuns } from "../lib/use-runs";

const fieldClassName =
  "border-surface-600 bg-surface-950 text-surface-50 placeholder:text-surface-500 focus-visible:border-accent-500 mt-1 w-full rounded border px-2 text-[12px] outline-none";

function FreezeForm({
  dashboard,
  onFreeze,
}: {
  dashboard: Dashboard;
  onFreeze: (input: { name: string; note: string }) => void;
}) {
  const runs = useRuns();
  const summary = useMemo(() => freezeSummary(runs, dashboard), [runs, dashboard]);
  const [name, setName] = useState(() => defaultFreezeName(dashboard.name, new Date()));
  const [note, setNote] = useState("");
  return (
    <>
      <Dialog.Title className="text-surface-50 text-[14px] font-semibold">
        Freeze dashboard
      </Dialog.Title>
      <Dialog.Description className="text-surface-400 mt-2 text-[12px] leading-5">
        Freezing saves this dashboard’s layout together with the data it shows now. The frozen copy
        never changes, even when the run is re-run or deleted. The live dashboard stays as it is.
      </Dialog.Description>
      <label className="text-surface-300 mt-4 block text-[11px] font-medium">
        Name
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          className={`${fieldClassName} h-8`}
        />
      </label>
      <label className="text-surface-300 mt-3 block text-[11px] font-medium">
        Note
        <textarea
          value={note}
          onChange={(event) => setNote(event.target.value)}
          rows={3}
          placeholder="optional · why it was frozen, who it was shown to"
          className={`${fieldClassName} resize-none py-1.5 leading-5`}
        />
      </label>
      <dl className="border-surface-700 text-surface-300 mt-4 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded border px-3 py-2 text-[11px]">
        <dt className="text-surface-400">Layout</dt>
        <dd>
          {plural(summary.tabs, "tab")}, {plural(summary.elements, "element")}
        </dd>
        <dt className="text-surface-400">Results</dt>
        <dd>{summary.results.join(", ") || "None"}</dd>
        <dt className="text-surface-400">Comparisons</dt>
        <dd>{summary.comparisons.join(", ") || "None"}</dd>
      </dl>
      <div className="mt-5 flex justify-end gap-2">
        <DialogSupportActions />
        <Dialog.Close className="text-surface-300 hover:bg-surface-700 hover:text-surface-50 h-8 rounded px-3 text-[12px] font-medium outline-none">
          Cancel
        </Dialog.Close>
        <button
          type="button"
          onClick={() => onFreeze({ name, note })}
          className="bg-accent-600 hover:bg-accent-500 h-8 rounded px-3 text-[12px] font-medium text-white outline-none"
        >
          Freeze
        </button>
      </div>
    </>
  );
}

// The form mounts when the dialog opens, so its name starts from today's date each time.
export function FreezeDialog({
  dashboard,
  open,
  onOpenChange,
  onFreeze,
}: {
  dashboard: Dashboard;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onFreeze: (input: { name: string; note: string }) => void;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Popup className="border-surface-600 bg-surface-800 fixed top-1/2 left-1/2 z-40 w-[440px] max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 rounded-lg border p-5 shadow-2xl shadow-black/50 outline-none">
          <FreezeForm dashboard={dashboard} onFreeze={onFreeze} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
