<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 699: Save a draft as a scenario with a reference and a commit

| ADR        | 699                                                                                                                                      |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Status     | Implemented. Proposed on 11 December 2026.                                                                                               |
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
A draft with no changes, one with a new entity, or one whose operations are all left out is refused before the reference is made.
A commit that fails leaves a reference at the parent's revision, or at a part of the scenario.
So when a commit fails, the frontend deletes the reference it made and keeps the draft, with the failure shown on it.
A commit whose connection failed may have succeeded, as for any commit ([#674](https://github.com/manta-plan/manta/pull/674)).
The frontend therefore lists the references first, and keeps the reference only when the failed commit was the last and the reference moved past the revisions the save knows.
A reference after any other failure holds a part of the scenario, which is worse than none, so it is deleted.
When the frontend cannot list or delete, it keeps the reference and says so.

**Names.**
The reference name is the draft's name in lowercase letters, digits, and dashes, at most 48 characters, or `scenario` when none is left.
When a reference of that name exists, `-2`, `-3`, and so on is added.
The draft's name is the `label`, and its description, when it has one, is the `description`.
The reference is made at the parent's revision, as the frontend holds it.
Each commit expects the revision that the commit before it returned.
A 409 on any step makes the frontend show that the project changed while saving, and tell the user to reload and save again.

**Changes to operations.**
Each change becomes one or more operations, in the order of the draft.

| Change | Operation |
| --- | --- |
| `set` of an attribute on one entity | one `set`, with `at` of the entity and the `value` |
| `set` on the entities that match a type, a carrier, and a location | one `set`, with the matched entities in `at` |
| `multiply` or `add` of an attribute that holds a constant | one `set` with `at` of the matched entities and `values` of the new constants, aligned to `at` |
| `multiply` or `add` of an attribute that holds a time series | one `set` per entity and period, with `at` of the entity, the period and its timesteps (its snapshots, when the record has no periods), and `values` of the new series |

The frontend matches the entities when it saves, in the period shown, against the parent's revision, and lists them by name in `at`, so the commit does not depend on how the filter reads later.
One operation lists at most 20,000 entities or timesteps, and a larger change becomes more operations.
A later change starts from the value an earlier change of the draft left.
An entity whose new value is not a finite number is left out and counted, and the save shows the count.

**Size.**
The series of an entity has one value for each timestep of each period, so one change can send many numbers.
On the example project, a multiply of `marginal_cost` over 433 generators, 11 of which hold a series, is 289,502 values in 34 operations, or 11 MB.
Two limits bound a commit.
Caddy refuses a commit body over 10 MB, and the backend waits 60 seconds for the session, which took longer than that to apply 8 MB of series values.
So the frontend splits the operations, in order, into commits of about 2 MB, each on the revision of the one before, and the scenario is the last of them.
One operation larger than that is a commit of its own.
The example's change was 8 commits and took a few minutes.
The 2 MB is a guess that ends well inside the 60 seconds, and it was not tuned.

Two more limits guard the user.
Over 2 MB in all, the draft row says how long the save takes, at about 3 MB a minute, and waits for the user to confirm.
Over 25 MB, the save is refused before anything is made, and the row tells the user to narrow the changes or to save them in separate drafts.

**After the save.**
The frontend removes the draft once the commits succeed.
It lists the references again, reads the changes of the new scenario, and shows the scenario when the listing succeeds.
A scenario that the draft started from keeps its own revision, because a commit moves only the new reference.

## Consequences

- A user can save a draft, run on it, and compare it, once a run takes a scenario.
- No backend, session, or `datarecord` change is needed, and no table.
- The frontend does the arithmetic, so an edit that arrives between the read and the commit is not seen: the parent's revision pins the read, and a moved parent is refused.
- A time-series change is slow: the example's takes minutes, and a save leaves a scenario of several revisions. Add `multiply` and `add` to the session when this is too slow, and the commits then shrink to the operations themselves.
- A save that fails part-way leaves revisions that no reference points to. They are unreachable and harmless, and a later cleanup can drop them.
- A new entity cannot be saved, so a draft with one stays in the browser, and the save is off for it, until [#697](https://github.com/manta-plan/manta/issues/697).
- The frontend changes: the draft slice, the Build tab's draft panel, and the README and user guide.
