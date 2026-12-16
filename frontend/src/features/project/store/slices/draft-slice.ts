// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import {
  loadProjectDrafts,
  saveProjectDrafts,
  type ChangeDialogSeed,
  type DraftChange,
  type DraftChangeInput,
  type DraftScenario,
  type EntityDialogSeed,
} from "../../lib/draft-scenarios";
import type { DraftBase } from "../../lib/draft-expansion";
import {
  saveDraft,
  SaveFailure,
  SaveMayHaveLanded,
  SaveNeedsConfirmation,
} from "../../lib/draft-save";
import type { RecordHandle } from "../../lib/record-server/handle";
import type { ProjectStoreGet, ProjectStoreSet } from "../types";

// Draft scenarios (see lib/draft-scenarios): the project's, which one the Build
// tab shows, and the dialogs that make and change them. They stay in the
// browser (localStorage, per project) until saveDraftToProject saves one as a
// scenario of the project (lib/draft-save).

/** A draft's save: in flight, or why the last one failed. */
export interface DraftSaveState {
  saving: boolean;
  error: string | null;
  /** What the save is waiting for the user to confirm, when it is large. */
  confirm?: string;
}

/** What a save left out, shown once after it. */
export interface DraftSaveNote {
  scenario: string;
  label: string;
  leftOut: number;
  /** What the save could not do afterwards, such as show the scenario. */
  warning?: string;
}

const newId = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;

export function createDraftSlice(set: ProjectStoreSet, get: ProjectStoreGet) {
  // Every change to the drafts is saved with the project.
  const update = (change: (drafts: DraftScenario[]) => DraftScenario[]) =>
    set((state) => {
      const drafts = change(state.draftScenarios);
      saveProjectDrafts(state.currentProjectId, drafts);
      return { draftScenarios: drafts };
    });
  const touch = (draft: DraftScenario, patch: Partial<DraftScenario>): DraftScenario => ({
    ...draft,
    ...patch,
    updatedAt: new Date().toISOString(),
  });

  return {
    draftScenarios: [] as DraftScenario[],
    loadProjectDrafts: (projectId: string) =>
      set({ draftScenarios: loadProjectDrafts(projectId), shownDraftId: null }),

    createDraft: (input: {
      recordId: string;
      parent: string;
      name: string;
      description: string;
      amend?: boolean;
    }): DraftScenario => {
      const now = new Date().toISOString();
      const draft: DraftScenario = {
        id: newId("draft"),
        ...input,
        name: input.name.trim(),
        description: input.description.trim(),
        changes: [],
        createdAt: now,
        updatedAt: now,
      };
      update((drafts) => [...drafts, draft]);
      return draft;
    },
    amendScenario: (scenario: string) => {
      const { record, draftScenarios } = get();
      if (!record) return;
      const draft =
        draftScenarios.find(
          (item) => item.amend && item.parent === scenario && item.recordId === record.info.id,
        ) ??
        get().createDraft({
          recordId: record.info.id,
          parent: scenario,
          name: `Changes to ${record.info.revisions.find((item) => item.name === scenario)?.label ?? scenario}`,
          description: "",
          amend: true,
        });
      get().showDraft(draft.id);
    },
    updateDraft: (id: string, patch: { name?: string; description?: string }) =>
      update((drafts) =>
        drafts.map((draft) =>
          draft.id === id
            ? touch(draft, { ...patch, name: (patch.name ?? draft.name).trim() })
            : draft,
        ),
      ),
    deleteDraft: (id: string) => {
      update((drafts) => drafts.filter((draft) => draft.id !== id));
      if (get().shownDraftId === id) set({ shownDraftId: null });
    },
    /** Adds the change, or replaces the draft's change with its id. */
    saveDraftChange: (draftId: string, change: DraftChangeInput) => {
      if (get().draftSaves[draftId]?.saving) return;
      update((drafts) =>
        drafts.map((draft) => {
          if (draft.id !== draftId) return draft;
          const saved = { ...change, id: change.id ?? newId("change") } as DraftChange;
          const exists = draft.changes.some((item) => item.id === saved.id);
          return touch(draft, {
            changes: exists
              ? draft.changes.map((item) => (item.id === saved.id ? saved : item))
              : [...draft.changes, saved],
          });
        }),
      );
    },
    removeDraftChange: (draftId: string, changeId: string) => {
      if (get().draftSaves[draftId]?.saving) return;
      update((drafts) =>
        drafts.map((draft) =>
          draft.id === draftId
            ? touch(draft, { changes: draft.changes.filter((change) => change.id !== changeId) })
            : draft,
        ),
      );
    },

    // Saving: per draft, whether a save is in flight and why the last one failed
    // (kept in memory only), and what the last successful save left out.
    draftSaves: {} as Record<string, DraftSaveState>,
    draftSaveNote: null as DraftSaveNote | null,
    dismissDraftSaveNote: () => set({ draftSaveNote: null }),
    dismissDraftSave: (id: string) =>
      set((current) => {
        const { [id]: _, ...rest } = current.draftSaves;
        return { draftSaves: rest };
      }),
    saveDraftToProject: async (
      id: string,
      read: (handle: RecordHandle) => Promise<DraftBase>,
      confirmed = false,
    ): Promise<void> => {
      const draft = get().draftScenarios.find((item) => item.id === id);
      const { record } = get();
      if (!draft || !record || get().draftSaves[id]?.saving) return;
      const track = (state: DraftSaveState | null) =>
        set((current) => {
          const { [id]: _, ...rest } = current.draftSaves;
          return { draftSaves: state ? { ...rest, [id]: state } : rest };
        });
      const parent = record.info.revisions.find((revision) => revision.name === draft.parent);
      if (!parent) {
        track({
          saving: false,
          error: `The scenario ${draft.parent} is no longer in the project.`,
        });
        return;
      }
      track({ saving: true, error: null });
      set({ draftSaveNote: null });
      let saved;
      try {
        const handle = record.handle.withRevision(parent.id);
        await handle.register();
        saved = await saveDraft({
          project: record.handle.project,
          store: record.info.id,
          draft,
          parent: { name: parent.name, id: parent.id },
          taken: record.info.revisions.map((revision) => revision.name),
          read: () => read(handle),
          confirmed,
        });
      } catch (error) {
        if (error instanceof SaveNeedsConfirmation) {
          track({ saving: false, error: null, confirm: error.message });
          return;
        }
        if (error instanceof SaveMayHaveLanded) {
          track({ saving: false, error: null, confirm: error.message });
          void get().refreshRevisions();
          return;
        }
        track({ saving: false, error: error instanceof Error ? error.message : String(error) });
        if (error instanceof SaveFailure && error.kept) void get().refreshRevisions();
        return;
      }
      track(null);
      get().deleteDraft(id);
      let refreshed = true;
      try {
        await get().refreshRevisions();
      } catch (error) {
        refreshed = false;
        console.error("Failed to list the saved scenario", error);
      }
      const name = saved.reference.name;
      set({
        draftSaveNote: {
          scenario: name,
          label: saved.reference.label,
          leftOut: saved.leftOut,
          ...(refreshed
            ? {}
            : {
                warning:
                  "The project's scenarios could not be listed again: reload the page to see it.",
              }),
        },
      });
      if (refreshed && get().record?.info.revisions.some((revision) => revision.name === name))
        get().showScenario(name);
    },

    // Showing a draft shows its parent: the server has only that. Showing
    // anything else (showScenario) stops showing the draft.
    shownDraftId: null as string | null,
    showDraft: (id: string) => {
      const draft = get().draftScenarios.find((item) => item.id === id);
      if (!draft) return;
      get().showScenario(draft.parent);
      set({ shownDraftId: id });
    },

    scenarioDialog: null as { mode: "new" } | { mode: "edit"; draftId: string } | null,
    openScenarioDialog: (dialog: { mode: "new" } | { mode: "edit"; draftId: string }) =>
      set({ scenarioDialog: dialog }),
    closeScenarioDialog: () => set({ scenarioDialog: null }),

    changeDialog: null as ChangeDialogSeed | null,
    openChangeDialog: (seed: ChangeDialogSeed) => set({ changeDialog: seed }),
    closeChangeDialog: () => set({ changeDialog: null }),

    entityDialog: null as EntityDialogSeed | null,
    openEntityDialog: (seed: EntityDialogSeed) => set({ entityDialog: seed }),
    closeEntityDialog: () => set({ entityDialog: null }),
  };
}
