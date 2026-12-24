<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Architecture decision records

An architecture decision record (ADR) is a page about one decision on how Manta is built.
It states what was decided, why, and the design that came out of it.

## When to write one

Write an ADR for a decision that is costly to reverse or that reaches across services.
Examples are a service boundary, where data lives, and a tool the services depend on.
So are how Manta is deployed and the protocol between the frontend, backend, and runner.
Decisions about how the team works, such as sprint length, need no ADR.
Neither does a choice inside one module that the code and its review explain.

## Plans and status

An ADR may be accompanied by a plan of how the decision should be implemented.
If the plan is _short_, include it in the `design` section of your ADR.
If the plan is _long_, put it in a folder `NNNN-title/` in the same directory as the ADR and summarise it in the `design` section of the ADR.
An implementation PR can then link to this plan to support review; the plan should be updated if the implementation deviates from it.
Once implementation is merged, the plan folder should be **removed**, leaving the ADR with the final design summary.

The last PR to merge, whether the ADR PR or an implementation PR, completes the ADR.
It rewrites the design section to describe the design as built, deletes any plan folder, and sets the status to Implemented.
The ADR then links to the plan at its last commit or ADR PR in case we ever need to consult the plan again.

An implemented ADR is not edited, except to update its status or to make its prose clearer.
To change a decision, write a new ADR and set the old one's status to "Superseded by ADR N".
This includes a decision made for the MVP and revisited after it.

## How to write one

1. Copy the [template](_template.md) to `NNNN-title.md`.
   `NNNN` is the number of the PR that adds the ADR, or of the issue where the decision was made, padded to four digits.
   Keep the title and the file name short, because both appear in the nav, in links, and in every review.
   The title is the decision in roughly ten words or fewer.
   The file name is the number and at most five words that name the subject.
   It does not repeat the title.
   For PR #303, that is `0303-datarecord-session-containers.md`.
   Issues and PRs share one sequence of numbers on GitHub, so two ADRs never get the same number.
   None is renumbered when another is rejected.
   Open the PR as a draft to learn its number before naming the files.
2. Fill it in.
   Link to discussions and comparisons rather than copying them in.
3. Add a row to the table below.
   Add the page under "Architecture decisions" in the nav in `mkdocs.yml`.

## Decisions

| ADR | Title | Status |
| --- | ----- | ------ |
| [303](0303-read-and-edit-datarecord-stores-through-one-session-container-per-user-and-project.md) | Read and edit datarecord stores through one session container per user and project | Proposed |
| [328](0328-serve-the-backend-from-several-workers-that-share-their-limits-through-files.md) | Serve the backend from several workers that share their limits through files | Implemented |
| [373](0373-keep-registrations-only-in-the-running-session.md) | Keep registrations only in the running session and register them again after a restart | Implemented |
| [457](0457-limit-the-memory-and-cpu-of-each-container-and-not-the-number-of-sessions.md) | Limit the memory and CPU of each container, and not the number of sessions | Implemented |
| [497](0497-inject-instance-settings-from-github.md) | Inject per-instance settings into a deployment from GitHub | Implemented, superseded in part by ADR 666 |
| [616](0616-send-logs-and-metrics-of-a-deployed-instance-to-google-cloud.md) | Send the logs and metrics of a deployed instance to Google Cloud | Proposed |
| [637](0637-publish-the-results-of-a-finished-run-as-references.md) | Publish the results of a finished run as references | Accepted |
| [666](0666-let-a-deploy-run-override-the-settings-of-an-instance.md) | Let a Deploy run override the settings of an instance | Implemented |
| [694](0694-block-library-sources.md) | Choose block libraries in the backend and run each block by its locator | Proposed |
| [705](0705-reuse-the-output-of-a-block-step-that-ran-before.md) | Reuse the output of a block step that ran before with the same input, settings, and image | Accepted |
| [708](0708-call-vertex-ai-as-the-vms-service-account-for-the-chat-of-a-deployed-instance.md) | Call Vertex AI as the VM's service account, with no API key | Proposed |
| [732](0732-identify-a-library-playbook-by-its-file-stem.md) | Identify a library playbook by its file stem, with a display name and a description | Proposed |
| [755](0755-keep-the-scenario-a-run-was-created-from-on-the-run.md) | Keep the scenario a run was created from on the run | Accepted |
| [757](0757-add-changes-to-a-saved-scenario.md) | Add changes to a saved scenario by committing to its own reference | Implemented |
| [766](0766-result-aggregation.md) | Record how each solve grouped its inputs | Implemented |
| [938](0938-browser-tables-in-analyse.md) | Answer charts from tables kept in the browser | Implemented |
