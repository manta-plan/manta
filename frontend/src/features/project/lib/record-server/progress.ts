// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { create } from "zustand";

/** A call of the datarecord session that reports its steps while it runs. */
export type ProgressCall =
  | { kind: "session"; step: string | null }
  | {
      kind: "registration";
      name: string;
      label: string | null;
      step: string | null;
      done: number | null;
      total: number | null;
    };

export type ProgressStep = { step: string; done?: number; total?: number };

interface ProgressState {
  calls: Record<number, ProgressCall>;
}

export const useProgressStore = create<ProgressState>(() => ({ calls: {} }));

let lastId = 0;

/** Adds a call in flight and returns the id that updates and ends it. */
export function beginProgress(call: ProgressCall): number {
  lastId += 1;
  const id = lastId;
  useProgressStore.setState((state) => ({ calls: { ...state.calls, [id]: call } }));
  return id;
}

/** Records the step a call has reached; a step without a count clears the count of the last. */
export function updateProgress(id: number, { step, done, total }: ProgressStep): void {
  useProgressStore.setState((state) => {
    const call = state.calls[id];
    if (!call) return state;
    const next: ProgressCall =
      call.kind === "session"
        ? { ...call, step }
        : { ...call, step, done: done ?? null, total: total ?? null };
    return { calls: { ...state.calls, [id]: next } };
  });
}

export function endProgress(id: number): void {
  useProgressStore.setState((state) => {
    if (!(id in state.calls)) return state;
    const { [id]: _ended, ...calls } = state.calls;
    return { calls };
  });
}

const REGISTRATION_STEPS: Record<string, string> = {
  views: "views",
  static: "static views",
  summary: "summary",
  packs: "packs",
  diff: "changes",
};

/** What the footer says of a call: `Preparing Base: summary 12 of 40`. */
export function describeCall(call: ProgressCall): string {
  if (call.kind === "session") {
    return call.step === "health" ? "Waiting for the session" : "Starting the session";
  }
  const subject = `Preparing ${call.label ?? "a revision"}`;
  if (call.step === null) return subject;
  const step = REGISTRATION_STEPS[call.step] ?? call.step;
  const count = call.done !== null && call.total !== null ? ` ${call.done} of ${call.total}` : "";
  return `${subject}: ${step}${count}`;
}
