// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";
import type {
  PlaybookDetail,
  RunInputs,
  ValidatePlaybookConfigResponse,
} from "../../utils/playbookTypes";
import { validatePlaybookConfig } from "../playbooks/api";
import { toMessage } from "./run-draft";
import { checkDelayMs } from "./store/runs-store";

type InputsCheck = {
  /** The last answer about this playbook, which stays until the next one; null before the first. */
  answer: ValidatePlaybookConfigResponse | null;
  /** Why the last check failed; null when it gave an answer. */
  error: string | null;
};

const unchecked: InputsCheck = { answer: null, error: null };

/**
 * The backend's check of `inputs`, for a run that is not a draft yet. It is repeated once the
 * inputs have not changed for `checkDelayMs`, as the check of a draft is.
 */
export function useInputsCheck(detail: PlaybookDetail | undefined, inputs: RunInputs): InputsCheck {
  const [last, setLast] = useState<InputsCheck & { playbook: string | null }>({
    ...unchecked,
    playbook: null,
  });
  const playbook = detail?.id;

  useEffect(() => {
    if (playbook === undefined) {
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;

    async function check(id: string) {
      let result: InputsCheck;

      try {
        const answer = await validatePlaybookConfig(id, { inputs, settings: {} }, signal);
        result = { answer, error: null };
      } catch (error) {
        result = { answer: null, error: toMessage(error, "The check failed.") };
      }

      if (!signal.aborted) {
        setLast({ ...result, playbook: id });
      }
    }

    const timer = setTimeout(() => void check(playbook), checkDelayMs);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [playbook, inputs]);

  return last.playbook === playbook ? last : unchecked;
}
