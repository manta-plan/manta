<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 699: Save a draft as a scenario with a reference and a commit

| ADR        | 699                                                                                                                                      |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Status     | Proposed, 11 December 2026.                                                                                                              |
| Decided in | The issue [#699](https://github.com/manta-plan/manta/issues/699). TODO: the author states in their own words who decided this and where. |

> [!NOTE]
> The rest of this ADR was drafted with AI assistance.
> The author reviews it, and writes the intent above and completes the "Decided in" row in their own words.

## Context

The Build tab lets a user draft a scenario: a name, a parent scenario, and an ordered list of changes ([#633](https://github.com/manta-plan/manta/issues/633), [#698](https://github.com/manta-plan/manta/pull/698)).
A draft lives in the browser's local storage, and no run, Inspect, or Analyse can use it.

The backend can already make a scenario of one revision.
`POST .../datarecord-references` makes a reference from a base reference, and `POST .../datarecord-revisions` commits a changeset to a reference that points to a revision of the kind `scenario`, and moves the reference to the new revision ([ADR 303](0303-read-and-edit-datarecord-stores-through-one-session-container-per-user-and-project.md)).
The datarecord session applies the changeset, and it accepts only `set` operations: `{"op": "set", "name", "at", "where", "value" | "values"}`.
`add`, `remove`, and table payloads are not there yet, so a new entity cannot be committed.

A draft change has three operations, `set`, `multiply`, and `add`, and a target that is one entity or the entities that match a type, a carrier, and a location.
Only `set` is an operation of the session.

Constraints:

- The MVP adds no tables to Postgres ([#283](https://github.com/manta-plan/manta/issues/283)).
- The session, the backend routes, and `datarecord` stay as they are.
- A saved scenario must appear in every reader that already lists the references of the store, with no change in that reader.

## Decision

The frontend saves a draft by making a reference from the draft's parent and committing the draft's changes to it, as `set` operations.
It turns `multiply` and `add` into `set` operations itself: it reads the current values in the draft's parent, computes the new ones, and sends them as `values`.
A saved draft leaves the browser's local storage, and the scenario is listed like any other.

Other options:

- Add `multiply` and `add` operations to the session, so that the session computes them.
  The payload is then small, and the computation sits next to the data, but it needs a change in `datarecord` and the session first.
  The frontend expansion can be dropped for it when it exists, because the commit route passes the changeset through.
- A backend endpoint that takes the draft's own format (`toChangeSet`) and turns it into a changeset.
  It would keep the browser free of arithmetic, but it puts the target matching and the value reads into a second place, and stores a format that nothing else uses.
- Keep the drafts in the browser until `add` exists, so that one save handles entities as well.
  A scenario of values only is useful by itself, and entity creation is [#697](https://github.com/manta-plan/manta/issues/697).

## Design

```text
Build tab                     backend                              session
  draft ──save──▶ POST datarecord-references ──▶ store.json
        │            (name, base, revision, label, description)
        └────────▶ POST datarecord-revisions ──────────────────▶ POST /commits
                     (reference, expected_revision, changeset)       set, set, …
```

**Order and failure.**
The frontend makes the reference first, because a commit needs one, and then commits.
A commit that fails leaves a reference at the parent's revision, which is a scenario with no changes.
So when the commit is refused or fails, the frontend deletes the reference it made and keeps the draft, with the failure shown on it.
The commit of a failed connection may have succeeded, as for any commit ([ADR 373](0373-keep-registrations-only-in-the-running-session.md)), so the frontend reads the reference before it deletes it, and keeps it when it has moved.

**Names.**
The reference name comes from the draft's name, in the characters that a reference name allows, with a short suffix when a reference of that name exists.
The draft's name is the `label`, and its description is the `description`.
The parent is the reference that the draft starts from, and `expected_revision` is the revision the frontend last read for it.
A parent that has moved answers 409, and the frontend tells the user to reload.

**Changes to operations.**
Each change becomes one or more operations, in the order of the draft.

| Change | Operation |
| --- | --- |
| `set` of an attribute on one entity | one `set`, with `at` of the entity and the `value` |
| `set` on the entities that match a type, a carrier, and a location | one `set`, with the matched entities in `at` |
| `multiply` or `add` of an attribute that holds a constant | one `set` with `at` of the matched entities and `values` of the new constants, aligned to `at` |
| `multiply` or `add` of an attribute that holds a time series | one `set` per entity, with `at` of the entity and its snapshots and `values` of the new series |

The matched entities are the ones the dialog counted, in the period the dialog showed, and the frontend lists them by name in `at`, so the commit does not depend on how the filter reads later.
An entity that has no stored value to change, and a `multiply` or `add` with no value before it, are left out and counted, and the save shows the count.

**Size.**
The series of an entity has one value for each snapshot, so one change can send many numbers.
The frontend splits a change into operations of a bounded size.
The limit is set when the code is written, from the largest change of the example project.

**After the save.**
The frontend lists the references again, shows the new scenario, and removes the draft.
A scenario that the draft started from keeps its own revision, because a commit moves only the new reference.

## Consequences

- A user can save a draft, run on it, and compare it, once a run takes a scenario.
- No backend, session, or `datarecord` change is needed, and no table.
- The frontend does the arithmetic, so an edit that arrives between the read and the commit is not seen: the parent's revision pins the read, and a moved parent is refused.
- A large time-series change sends a large request. Revisit when one fails for size, and then add `multiply` and `add` to the session.
- A new entity cannot be saved, so a draft with one stays in the browser, and the save is off for it, until [#697](https://github.com/manta-plan/manta/issues/697).
- The frontend changes: the draft slice, the Build tab's draft panel, and the README and user guide.
