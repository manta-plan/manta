// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";
import useSWR, { useSWRConfig, type ScopedMutator } from "swr";
import { create } from "zustand";
import { ApiError } from "../../api/manta";
import { projectRunsKey } from "../analyse/lib/use-runs";
import { useSessionUser } from "../auth/session";
import { acceptProposal, getProposal, listProposals, rejectProposal } from "./api";
import { showNewDashboard, showNewRun } from "./show-result";
import type { Proposal, ProposalList } from "./types";

const LIST_REFRESH_MS = 60_000;
const APPLYING_REFRESH_MS = 10_000;

/** The cache key of a user's proposals; the user is part of it so a second sign-in never reads the first's. */
export function proposalsKey(user: string) {
  return ["proposals", user] as const;
}

export function proposalKey(user: string, uuid: string) {
  return ["proposal", user, uuid] as const;
}

function useUserId(): string | null {
  return useSessionUser()?.claims.sub ?? null;
}

/**
 * The user's proposals; null when AI can propose nothing on this instance, or when that is not
 * known. While it can, they are read again on focus and every minute that the page is visible, as
 * those of outside assistants arrive at any time.
 */
export function useProposals(): Proposal[] | null {
  const user = useUserId();
  const [isOn, setIsOn] = useState(false);
  const { data } = useSWR(user === null ? null : proposalsKey(user), listProposals, {
    revalidateOnFocus: isOn,
    refreshInterval: isOn ? LIST_REFRESH_MS : 0,
    errorRetryCount: isOn ? undefined : 3,
  });
  const isEnabled = data?.enabled === true;
  if (isEnabled !== isOn) setIsOn(isEnabled);
  return isEnabled ? data.items : null;
}

/**
 * Brings the list in line with `proposal`. The list is read again when it has not loaded, as this
 * change drops an answer still on its way, and when it lacks a pending proposal.
 */
function updateList(mutate: ScopedMutator, user: string, proposal: Proposal) {
  void mutate<ProposalList>(
    proposalsKey(user),
    (list) =>
      list && {
        ...list,
        items: list.items.map((item) => (item.uuid === proposal.uuid ? proposal : item)),
      },
    {
      revalidate: (list?: ProposalList) =>
        list === undefined ||
        (proposal.status === "pending" && !list.items.some((item) => item.uuid === proposal.uuid)),
    },
  );
}

/**
 * One proposal as the backend has it now; `known` stands in for it until it is read. It is
 * undefined while it loads, and when it cannot be read or is gone.
 */
export function useProposal(uuid: string, known?: Proposal) {
  const user = useUserId();
  const { mutate: mutateAny } = useSWRConfig();
  const { data, error, mutate } = useSWR(
    user === null ? null : proposalKey(user, uuid),
    () => getProposal(uuid),
    {
      fallbackData: known,
      errorRetryCount: 3,
      onSuccess: (proposal) => {
        if (user !== null) updateList(mutateAny, user, proposal);
      },
    },
  );
  const isApplying = data?.status === "applying";

  useEffect(() => {
    if (!isApplying) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void mutate();
    }, APPLYING_REFRESH_MS);
    return () => clearInterval(timer);
  }, [isApplying, mutate]);

  const isGone = error instanceof ApiError && error.status === 404;
  return {
    proposal: isGone ? undefined : data,
    isLoading: data === undefined && error === undefined,
  };
}

export type ProposalAnswer = "accept" | "reject";

/**
 * The answers on their way and why the last one failed, by proposal. They are kept outside the
 * dialog, so that closing and opening it again cannot send an answer twice.
 */
const useAnswers = create<{
  sending: Record<string, ProposalAnswer | undefined>;
  errors: Record<string, string | undefined>;
}>(() => ({ sending: {}, errors: {} }));

/** What the user can answer to a proposal, one answer at a time. */
export function useProposalAnswer(uuid: string) {
  const user = useUserId();
  const { mutate } = useSWRConfig();
  const sending = useAnswers((state) => state.sending[uuid]) ?? null;
  const error = useAnswers((state) => state.errors[uuid]) ?? null;

  const answer = async (given: ProposalAnswer) => {
    if (user === null || useAnswers.getState().sending[uuid]) return;
    useAnswers.setState((state) => ({
      sending: { ...state.sending, [uuid]: given },
      errors: { ...state.errors, [uuid]: undefined },
    }));
    const { proposal, failure } = await sendAnswer(uuid, given);
    if (proposal !== null) {
      await showResult(proposal, mutate);
      void mutate(proposalKey(user, uuid), proposal, { revalidate: false });
      updateList(mutate, user, proposal);
    }
    useAnswers.setState((state) => ({
      sending: { ...state.sending, [uuid]: undefined },
      errors: { ...state.errors, [uuid]: failure ?? undefined },
    }));
  };

  return { sending, error, answer };
}

/**
 * Sends the answer and returns the proposal after it. When the backend refuses it, as it does
 * when the proposal is no longer pending, or cannot be reached, the proposal is read again. An
 * answer that failed while the proposal still waits for one also returns why.
 */
async function sendAnswer(
  uuid: string,
  given: ProposalAnswer,
): Promise<{ proposal: Proposal | null; failure: string | null }> {
  try {
    const proposal = await (given === "accept" ? acceptProposal(uuid) : rejectProposal(uuid));
    return { proposal, failure: null };
  } catch (error) {
    const proposal = await getProposal(uuid).catch(() => null);
    const reason = error instanceof Error ? error.message : String(error);
    if (proposal === null) {
      return { proposal, failure: `Couldn't check if your answer arrived: ${reason}` };
    }
    return {
      proposal,
      failure: proposal.status === "pending" ? `Couldn't ${given} the change: ${reason}` : null,
    };
  }
}

async function showResult(proposal: Proposal, mutate: ScopedMutator) {
  const { status, change, project_uuid, result_uuid } = proposal;
  if (status !== "accepted" || change === null || result_uuid === null) return;
  if (change.kind === "create_dashboard") await showNewDashboard(project_uuid, result_uuid);
  else {
    showNewRun(project_uuid);
    void mutate(projectRunsKey(project_uuid));
  }
}
