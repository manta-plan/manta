<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 757: Add changes to a saved scenario by committing to its own reference

| ADR        | 757                                                                                                                                      |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Status     | Implemented in [#914](https://github.com/manta-plan/manta/pull/914), 17 December 2026                                                    |
| Decided in | The issue [#757](https://github.com/manta-plan/manta/issues/757). TODO(human): state in your own words who decided this and where.      |

> [!NOTE]
> The rest of this ADR was drafted with AI assistance.
> The author reviews it, and writes the intent above and completes the "Decided in" row in their own words.

## Context

A user saves a draft as a scenario, but the scenario cannot be changed afterwards.
The Build tab can only start a new draft, and saving it makes a second scenario ([#757](https://github.com/manta-plan/manta/issues/757)).
A user who wants one more change to a scenario must repeat all its changes in a new draft or keep a chain of scenarios that each add a little.

The backend already allows the edit.
`POST .../datarecord-revisions` commits a changeset to any reference that points to a revision of the kind `scenario` and moves the reference to the new revision.
It refuses the commit with a 409 when the reference no longer points to `expected_revision`.
A scenario that was saved from a draft is such a reference.
The save of a draft makes its reference and then uses the same route ([ADR 699](https://github.com/manta-plan/manta/pull/700)).

Three things are not there:

- The Build tab has no way to start a draft on a saved scenario, so a save always makes a reference.
- A large save is several commits, but no route moves a reference back or to a given revision, so a save that fails after its first commit cannot be undone.
- The tab that shows the scenario keeps the revision it opened.
  `showScenario` returns at once for the scenario that is shown, so a scenario that has a new revision is not read again.

Constraints:

- The backend, the session, and `datarecord` stay as they are, as in ADR 699.
- A run keeps the revision it started from and its scenario name ([ADR 755](0755-keep-the-scenario-a-run-was-created-from-on-the-run.md)).

## Decision

A saved scenario can get more changes.
The user starts a draft on the scenario, and saving it commits the draft's changes to the scenario's own reference and makes no reference.
The draft's parent is the scenario itself, so a change is counted and expanded against the values the scenario has now.

The first version is simple on purpose:

- A change applies to the current values of the scenario.
  A multiply on a scenario that already multiplies the same attribute compounds, and the user works out the product.
  The scenario's change row shows the net ratio against its own parent, which is what the scenario holds.
- A change cannot be removed from a saved scenario.
- A scenario made from this one and a run of it do not follow the edit.
  They keep the revision they started from.
- The save is one commit, so it either happens or does not.
  A draft that needs more than one commit is refused with the advice to split it into drafts.

Other options:

- Make a new scenario from the old one for every edit, as now.
  It needs no change, but the user never edits the scenario, so the list grows with each edit.
- Allow a save of several commits and undo the first ones when a later one fails.
  The session cannot undo: no route moves a reference back.
  Deleting the scenario's reference and making it again at the old revision is not atomic, because the scenario has no reference in between.
- Add a backend route that moves a reference to a revision, so that a long save can be undone.
  This is a larger change that the first version does not need.
  It can come with the `multiply` and `add` operations of the session, which also shrink the commits ([ADR 699](https://github.com/manta-plan/manta/pull/700)).
- Remove a change by committing the parent's values back.
  The scenario would hold a change that does nothing, yet its row would show it as a change.
  Removal needs its own design.

## Design

```text
Build tab                      backend                            session
  draft on scenario S
   (parent = S) ──save──▶ POST datarecord-revisions ───────────▶ POST /commits
                          (reference S, expected_revision,        set, set, …
                           changeset)
            ◀── reference S now at the new revision
   refresh revisions, then read S again at that revision
```

**The draft.**
A "+" on the row of a saved scenario that has a parent starts the draft, and pressing it again shows the same draft.
The base case has no "+", because it has no parent to compare against.
The draft is marked `amend`, holds the name of the scenario it adds to, and its parent is that scenario.
It shows that scenario, like any draft, and the count of a change is read from the scenario's revision.
Its name is a label in the browser only, so it has no rename or describe action, and saving it does not rename the scenario or change its description.

**The save.**
The save expands the changes against the scenario's current revision, as it does for a new scenario, and refuses the cases that ADR 699 refuses: no changes, a new entity, and no entity with a value to change.
It then makes no reference.
It commits the operations once, with `expected_revision` of the revision the frontend holds for the scenario.
When the operations are more than one commit holds, it refuses the save before anything is sent. The draft row then tells the user to narrow the changes or save them in separate drafts.
Each such draft is a save of its own, so each one either moves the reference or leaves it.
A 409 makes the frontend show that the project changed while saving and tell the user to reload.

A commit whose connection failed may have succeeded.
The frontend then lists the references.
When the scenario's reference moved past the revision it held, the commit may have landed, or another tab may have moved the reference, and nothing tells the two apart.
The draft stays, the scenario is shown as it is now, and the draft row warns that the scenario may already hold the changes and offers "Save anyway" or "Cancel", because saving again would add the changes a second time.
In every other failure the scenario is as it was, so the draft stays with the failure shown on it.
A draft cannot be changed while it is being saved, because a change made then would go with the draft when the save ends.

**After the save.**
The frontend removes the draft and lists the references again.
The refresh tries up to three times.
When it finds that the shown scenario's reference moved, it reads the scenario again at the new revision, which `showScenario` skips for a scenario that is already shown unless it is asked to.
A scenario switch that began before the refresh checks, when it ends, that it read the revision the record now names, and reads again when it did not.
The change rows, counts, and figures of the scenario come from that revision.

**What does not follow.**
A scenario made from this one holds the revision it was made from.
A run holds the revision it started from and the name of its scenario, so after an edit its scenario page shows a scenario that differs from what the run used.
The Run and Analyse pages already name a run by its stored scenario, so they stay right.

## Consequences

- A user can keep working on one scenario, so the list of scenarios does not grow with each edit.
- No backend, session, `datarecord`, or table change is needed.
- A large change of time series does not fit one commit and has to be split into drafts until the session gets `multiply` and `add`, or a route that moves a reference.
- An edit is final: the only way back is a new scenario made from an earlier revision, which the web app cannot do yet.
- A scenario and the runs and scenarios made from it can differ from each other after an edit, but nothing in the web app says so.
  Revisit this when a user mistakes one for the other, for example by marking a run whose scenario has moved on.
- The frontend changes: the draft slice, the Build tab's scenario rows and draft panel, the save in `draft-save.ts`, and the record slice's refresh and `showScenario`.
