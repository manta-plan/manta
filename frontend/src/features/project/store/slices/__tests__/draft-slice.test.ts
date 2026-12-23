// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { stubBrowser } from "../../../lib/record-server/__tests__/fake-session";
import type { ProjectState, ProjectStoreSet } from "../../types";
import { createDraftSlice } from "../draft-slice";

stubBrowser();

function createStore(): () => ProjectState {
  let state = {} as ProjectState;
  const set: ProjectStoreSet = (partial) => {
    state = { ...state, ...(typeof partial === "function" ? partial(state) : partial) };
  };
  state = createDraftSlice(set, () => state) as unknown as ProjectState;
  return () => state;
}

const change = {
  kind: "attribute" as const,
  attribute: "capital_cost",
  target: {
    kind: "entity" as const,
    entity: "g1",
    ctype: "Generator",
    carrier: null,
    location: null,
  },
  op: "multiply" as const,
  value: 2,
};

describe("the draft slice", () => {
  it("keeps the changes of a draft while it is being saved", () => {
    const get = createStore();
    const draft = get().createDraft({
      recordId: "store",
      parent: "wind",
      name: "Changes",
      description: "",
      amend: true,
    });
    get().saveDraftChange(draft.id, change);
    const [saved] = get().draftScenarios[0].changes;
    get().draftSaves[draft.id] = { saving: true, error: null };

    get().saveDraftChange(draft.id, { ...change, attribute: "marginal_cost" });
    get().removeDraftChange(draft.id, saved.id);

    expect(
      get().draftScenarios[0].changes.map((item) => item.id),
      "a change made during the save would be lost with the draft when it ends",
    ).toEqual([saved.id]);
  });
});
