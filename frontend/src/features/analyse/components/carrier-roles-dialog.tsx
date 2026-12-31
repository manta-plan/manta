// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Dialog } from "@base-ui/react/dialog";
import { useState } from "react";
import {
  DEFAULT_CARRIER_ROLES,
  parseCarrierList,
  setCarrierRoles,
  useCarrierRoles,
  type CarrierRoles,
} from "../lib/carrier-roles";

const fieldClassName =
  "border-surface-600 bg-surface-950 text-surface-50 placeholder:text-surface-400 focus-visible:border-accent-500 mt-1 w-full rounded border px-2 text-[12px] outline-none";

function CarrierRolesForm({ project, onDone }: { project: string; onDone: () => void }) {
  const roles = useCarrierRoles(project);
  const [variable, setVariable] = useState(roles.variable.join(", "));
  const [shedding, setShedding] = useState(roles.shedding);
  const [error, setError] = useState<string | null>(null);
  const save = (next: CarrierRoles) => {
    const result = setCarrierRoles(project, next);
    if (result.ok) onDone();
    else setError(result.error);
  };
  return (
    <>
      <Dialog.Title className="text-surface-50 text-[14px] font-semibold">
        Carriers of this network
      </Dialog.Title>
      <Dialog.Description className="text-surface-400 mt-2 text-[12px] leading-5">
        The dashboards read wind, solar and run of river, and load shedding, from the carrier names
        of the network. The defaults are PyPSA-Eur’s; a network that names them differently sets its
        own here. The setting is kept in this browser, per project.
      </Dialog.Description>
      <label className="text-surface-300 mt-4 block text-[11px] font-medium">
        Variable carriers
        <textarea
          value={variable}
          onChange={(event) => setVariable(event.target.value)}
          rows={3}
          placeholder="onwind, solar, ror"
          className={`${fieldClassName} resize-none py-1.5 leading-5`}
        />
        <span className="text-surface-400 font-normal">
          Separated by commas. Their output follows the weather: residual load, curtailment, the
          renewable share.
        </span>
      </label>
      <label className="text-surface-300 mt-3 block text-[11px] font-medium">
        Load shedding carrier
        <input
          value={shedding}
          onChange={(event) => setShedding(event.target.value)}
          className={`${fieldClassName} h-8`}
        />
        <span className="text-surface-400 font-normal">
          The carrier of the generators that stand for unserved energy. Their output counts as load
          shed.
        </span>
      </label>
      {error && (
        <p role="alert" className="text-danger-400 mt-3 text-[11px]">
          {error}
        </p>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <button
          type="button"
          onClick={() => save(DEFAULT_CARRIER_ROLES)}
          className="text-surface-300 hover:bg-surface-700 hover:text-surface-50 mr-auto h-8 rounded px-3 text-[12px] font-medium outline-none"
        >
          Reset to defaults
        </button>
        <Dialog.Close className="text-surface-300 hover:bg-surface-700 hover:text-surface-50 h-8 rounded px-3 text-[12px] font-medium outline-none">
          Cancel
        </Dialog.Close>
        <button
          type="button"
          onClick={() =>
            save({
              variable: parseCarrierList(variable),
              shedding: shedding.trim() || DEFAULT_CARRIER_ROLES.shedding,
            })
          }
          className="bg-accent-600 hover:bg-accent-700 h-8 rounded px-3 text-[12px] font-medium text-white outline-none"
        >
          Save
        </button>
      </div>
    </>
  );
}

// The form mounts when the dialog opens, so it starts from the saved setting each time.
export function CarrierRolesDialog({
  project,
  open,
  onOpenChange,
}: {
  project: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Popup className="border-surface-600 bg-surface-800 fixed top-1/2 left-1/2 z-40 w-[440px] max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 rounded-lg border p-5 shadow-2xl shadow-black/50 outline-none">
          <CarrierRolesForm project={project} onDone={() => onOpenChange(false)} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
