// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

/** A save the backend refused because the item changed there since it was loaded. */
export class ConflictError extends Error {}

export interface ListSyncOptions<T extends { id: string }> {
  /** How long an item rests, after its last change, before it is saved. */
  debounceMs: number;
  put: (projectId: string, item: T) => Promise<void>;
  remove: (projectId: string, id: string) => Promise<void>;
  /** Takes the backend's copy of an item whose save conflicted. */
  onConflict: (projectId: string, id: string) => Promise<void>;
  /** Tells the user a save or a delete failed. */
  onFailure: (action: "save" | "delete", item: T | null, error: unknown) => void;
}

export interface ListSync<T extends { id: string }> {
  /** Starts from the items the backend holds for `projectId`: none of them is saved again. */
  adopt: (projectId: string, items: T[]) => void;
  /** Looks at the current list, saving what changed and deleting what went. */
  update: (items: T[], currentProjectId: string | null) => void;
  /** Saves at once what is still waiting. */
  flush: () => Promise<void>;
  /** Marks `item` as what the backend holds, after a conflict took its copy. */
  accept: (item: T) => void;
}

/**
 * Keeps the backend's copy of a list of items in step with the list in the app. An item that
 * changed is saved after it rests for `debounceMs`, one request at a time per item, queued in order, so a burst of
 * edits makes one save; an item that went is deleted. Items are told apart by object identity,
 * as an edit makes a new object.
 */
export function createListSync<T extends { id: string }>(options: ListSyncOptions<T>): ListSync<T> {
  let projectId: string | null = null;
  let known = new Map<string, T>();
  let latest: T[] = [];
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const running = new Map<string, Promise<void>>();

  const attemptSave = async (forProject: string, id: string) => {
    const item = latest.find((candidate) => candidate.id === id);
    if (!item || known.get(id) === item) return;
    try {
      await options.put(forProject, item);
      if (projectId === forProject) known.set(id, item);
    } catch (error) {
      if (error instanceof ConflictError) await options.onConflict(forProject, id);
      else options.onFailure("save", item, error);
    }
    if (projectId !== forProject) return;
    const after = latest.find((candidate) => candidate.id === id);
    if (!after && known.delete(id)) await deleteRemote(forProject, id);
    else if (after && after !== item && known.get(id) !== after && !timers.has(id)) {
      schedule(forProject, id);
    }
  };

  const save = async (forProject: string, id: string) => {
    timers.delete(id);
    const attempt = (running.get(id) ?? Promise.resolve()).then(() => attemptSave(forProject, id));
    running.set(id, attempt);
    await attempt;
    if (running.get(id) === attempt) running.delete(id);
  };

  const deleteRemote = async (forProject: string, id: string) => {
    try {
      await options.remove(forProject, id);
    } catch (error) {
      options.onFailure("delete", null, error);
    }
  };

  const removeItem = async (forProject: string, id: string) => {
    await running.get(id);
    await deleteRemote(forProject, id);
  };

  const schedule = (forProject: string, id: string) => {
    clearTimeout(timers.get(id));
    timers.set(
      id,
      setTimeout(() => void save(forProject, id), options.debounceMs),
    );
  };

  return {
    adopt: (project, items) => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      projectId = project;
      known = new Map(items.map((item) => [item.id, item]));
      latest = items;
    },
    update: (items, currentProjectId) => {
      if (projectId === null || projectId !== currentProjectId) return;
      latest = items;
      const present = new Set(items.map((item) => item.id));
      for (const item of items) if (known.get(item.id) !== item) schedule(projectId, item.id);
      for (const id of timers.keys()) {
        if (present.has(id)) continue;
        clearTimeout(timers.get(id));
        timers.delete(id);
      }
      for (const id of [...known.keys()]) {
        if (present.has(id)) continue;
        known.delete(id);
        void removeItem(projectId, id);
      }
    },
    flush: async () => {
      const unsaved = latest.filter((item) => known.get(item.id) !== item).map((item) => item.id);
      const pending = new Set([...timers.keys(), ...unsaved]);
      for (const id of pending) {
        clearTimeout(timers.get(id));
        if (projectId) await save(projectId, id);
      }
      await Promise.all(running.values());
    },
    accept: (item) => {
      known.set(item.id, item);
    },
  };
}
