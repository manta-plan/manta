// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect } from "react";
import { useRunsStore } from "./store/runs-store";
import { runName } from "./utils";

/**
 * The name of the playbook with id `id`, or `id` itself when no playbook in `playbooks` has
 * that id, as before the library playbooks have loaded.
 */
export function playbookName(playbooks: { id: string; name: string }[], id: string): string {
  return playbooks.find((item) => item.id === id)?.name ?? id;
}

/** The library playbooks, loaded here if nothing has loaded them yet. */
export function useLibraryPlaybooks(): { id: string; name: string }[] {
  const playbooks = useRunsStore((s) => s.playbooks);
  const loadPlaybooks = useRunsStore((s) => s.loadPlaybooks);

  useEffect(() => {
    void loadPlaybooks();
  }, [loadPlaybooks]);

  return playbooks;
}

/** `playbookName` over the library playbooks, loaded here if nothing has loaded them yet. */
export function usePlaybookName(): (id: string) => string {
  const playbooks = useLibraryPlaybooks();
  return (id) => playbookName(playbooks, id);
}

/** `runName` of a run, by the name of its library playbook. */
export function useRunName(): (run: { playbook: string; number: number | null }) => string {
  const name = usePlaybookName();
  return (run) => runName(name(run.playbook), run.number);
}
