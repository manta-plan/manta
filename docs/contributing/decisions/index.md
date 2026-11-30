<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Architecture decision records

An architecture decision record (ADR) is a page about one decision on how Manta is built.
It states what was decided, why, and the design that came out of it.
It is written for Manta developers who were not part of the discussion.

An ADR may be accompanied by a plan of how the decision should be implemented.
If the plan is _short_, include it in the `design` section of your ADR.
If the plan is _long_, put it in a folder `NNNN-title/` in the same directory as the ADR, and summarise it in the `design` section of the ADR.
An implementation PR can then link to this plan to support review; the plan should be updated if the implementation deviates from it. 
Once implementation is merged, the plan folder should be **removed**, leaving the ADR with the final design summary.

The last PR to merge, whether the ADR PR or an implementation PR, completes the ADR.
It rewrites the design section to describe the design as built, deletes any plan folder, and sets the status to Implemented.
The ADR then links to the plan at its last commit, so the detail stays in the history.

An implemented ADR is not edited, except to update its status or to make its prose clearer.
To change a decision, write a new ADR and set the old one's status to "Superseded by ADR N".
This includes a decision made for the MVP and revisited after it.

## How to write one

1. Copy the [template](_template.md) to `NNNN-title.md`, with the decision as the title.
   `NNNN` is the number of the PR that adds the ADR, or of the issue where the decision was made, padded to four digits.
   For PR #303, that is `0303-one-session-container-per-user-and-project.md`.
   Issues and PRs share one sequence of numbers on GitHub, so two ADRs never get the same number, and none is renumbered when another is rejected.
   Open the PR as a draft to learn its number before naming the files.
2. Fill it in.
   Link to discussions and comparisons rather than copying them in.
3. Add a row to the table below.

## Decisions

| ADR | Title | Status |
| --- | ----- | ------ |
