// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Dialog } from "@base-ui/react/dialog";
import { DOCUMENTATION_URL } from "../../components/documentation-link";
import { MantaLogo } from "../home/components/manta-logo";
import { useTourUserId } from "../tours/first-use";
import { markBetaLimitsSeen, useBetaLimitsDue } from "./beta-limits-seen";

export const BETA_LIMITS_TITLE = "Welcome to the Manta beta";

export const TEST_DEPLOYMENT_URL = `${DOCUMENTATION_URL}contributing/test-deployment/`;

/** The beta's limits, as the first sign-in shows them and Help > About keeps them. */
export function BetaLimits() {
  return (
    <div className="text-surface-300 flex flex-col gap-2 text-[12px] leading-5">
      <p>This beta runs on a single server, so it has limits:</p>
      <ul className="marker:text-surface-500 list-disc space-y-1 pl-5">
        <li>
          The number of runs at once is limited, for each user and for the whole instance. A run
          waits in a queue until a slot frees up.
        </li>
        <li>The time a run may take is limited, and a longer run stops.</li>
        <li>The number of messages that Rai, the AI assistant, answers each day is limited.</li>
        <li>
          Nothing is backed up. We may reset the data at any time, for example after an update, and
          your runs, scenarios, and dashboards are then deleted.
        </li>
      </ul>
      <p>
        Version 1 of Manta will add Kubernetes support and infrastructure code to enable scaling
        compute to match usage and demand.
      </p>
      <p>
        Manta is open source. To run larger models or more runs at once, you can deploy it on your
        own machine or server: see{" "}
        <a
          href={TEST_DEPLOYMENT_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="text-surface-50 decoration-surface-500 hover:decoration-surface-50 underline underline-offset-2"
        >
          Test deployment
        </a>
        .
      </p>
    </div>
  );
}

/** The beta's limits, shown once to each user when they first sign in to this browser. */
export function BetaLimitsDialog() {
  const userId = useTourUserId();
  const isDue = useBetaLimitsDue();

  return (
    <Dialog.Root
      open={isDue}
      onOpenChange={(open) => {
        if (!open && userId) markBetaLimitsSeen(userId);
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Popup className="border-surface-600 bg-surface-800 fixed top-1/2 left-1/2 z-40 w-[440px] max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 rounded-lg border p-5 shadow-2xl shadow-black/50 outline-none">
          <div className="flex justify-center pb-4">
            <MantaLogo />
          </div>
          <div className="border-surface-600 border-t pt-4">
            <Dialog.Title className="text-surface-50 mb-2 text-[15px] font-semibold">
              {BETA_LIMITS_TITLE}
            </Dialog.Title>
            <Dialog.Description render={<div />}>
              <BetaLimits />
            </Dialog.Description>
          </div>
          <div className="mt-5 flex justify-end">
            <Dialog.Close className="bg-accent-600 hover:bg-accent-500 focus-visible:outline-accent-400 h-8 rounded px-3 text-[12px] font-medium text-white outline-none focus-visible:outline-2 focus-visible:outline-offset-2">
              Got it
            </Dialog.Close>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
