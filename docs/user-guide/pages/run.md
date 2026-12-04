<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Run tab

The **Run** tab is where you set up a playbook, start it on the data record of the project, and follow the run until it finishes.
A run is one pass of a playbook over the model, with the settings you chose.

!!! info "Written for the Manta MVP"

    This page describes the MVP of the Manta web app.
    If your Manta is newer, some controls and screenshots may differ from what you see.

[Playbooks and blocks](../playbooks.md) explains what a playbook is made of, and the [concepts page](../concepts.md) defines a run.
For the steps to start a run, see [Start and follow a run](../run.md).

<!-- screenshot: user-guide/pages/run-overview.png | The Run Workspace page with the statistics and the Recent runs table -->

## Sidebar

The sidebar has two panels.

The **Runs** panel lists your draft runs first, then the runs of the project, ten at a time.
Each run shows its status and the time it started.
Select a run to open its [run page](#run-page).
The panel has two buttons at the top: **Filter runs** opens the [run filters](#filters-and-search), and **New Run** opens the [New Run drawer](#new-run-drawer).

The **Playbooks by Scenario** panel lists each scenario of the data record.
Select the arrow beside a scenario to list the playbooks.
Select a playbook to open the **New Run** drawer with that scenario and playbook already picked.
The panel lists every playbook under every scenario, whether or not it suits the scenario.

## Run Workspace

The **Run Workspace** page opens when you open the **Run** tab.
Select **Refresh** to fetch the latest status of every run, or **New run** to open the **New Run** drawer.

### Run Statistics

| Counter         | Counts                                                                            |
| --------------- | --------------------------------------------------------------------------------- |
| **Total Runs**  | Every run of the project, and below it, the number of draft runs.                 |
| **Succeeded**   | The runs that completed, and the share of all runs that this is.                  |
| **In Progress** | The runs that are queued, pending or running.                                     |
| **Failed**      | The runs that failed, timed out or crashed.                                       |

A cancelled or paused run counts only in **Total Runs**.

**How Runs Work** has three cards, which state what a scenario, a playbook and a run are, with how many of each the project has.
When the project has no runs, **How Runs Work** comes first.

### Recent runs table

| Column       | Contents                                                                                     |
| ------------ | -------------------------------------------------------------------------------------------- |
| **Run**      | The name of the run, its run UUID and its playbook. Select the name to open the run page.    |
| **Status**   | The [status](#run-statuses) of the run.                                                      |
| **Started**  | The date and time the run started.                                                           |
| **Duration** | Always "-" in this version.                                                                  |
| **Trigger**  | Always **Manual** in this version.                                                           |
| **Owner**    | Your username. Manta does not record who started a run yet.                                  |
| **Actions**  | An arrow that shows the details of the run below its row.                                    |

The details below a row list the run UUID, the project UUID, the status as Manta stores it (**Backend status**) and the log of the run.
Select **Refresh** in the details to fetch the latest log.

Use **Previous** and **Next** below the table to move between pages of runs.

### Filters and search

**Filter runs** opens the **Run Filters** drawer, with a box for each status and one for **Draft**.
Tick the statuses you want to list.
**Clear Filters** removes every filter.

To find one run, enter its run UUID in **Search by run UUID**.
The search matches the whole UUID only.
A search clears the filters, and a filter clears the search.

## New Run drawer

The **New Run** drawer creates a draft run.
A draft run does not start until you select **Start** on its run page.

<!-- screenshot: user-guide/pages/run-new-run-drawer.png | The New Run drawer with a playbook and its global setting picked -->

| Field              | What it sets                                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------- |
| **Scenario**       | A label for the run: **None (base model)** or a scenario of the data record.                                  |
| **Playbook**       | The playbook to run.                                                                                          |
| Global settings    | A setting that decides which steps of the playbook run, such as **Expansion Mode**. Only some playbooks have one. |

!!! warning "The scenario does not change the run"

    In this version, every run starts from the base model of the data record, whichever scenario you pick.
    Manta keeps the scenario as a label on the draft only.

Select **Create Run** to create the draft run and open its run page.
**Create Run** is unavailable until you pick a playbook and Manta has loaded it.
Point at the button to see why it is unavailable.

The project has one data record, so the drawer does not ask for one.

## Run page

The run page shows one run.
It has a breadcrumb back to **Run Workspace**, the status of the run, the time it started, its run UUID and its playbook.
The **Input** card lists the scenario, the playbook and the data record.

<!-- screenshot: user-guide/pages/run-draft-page.png | The run page of a draft run, with the Planned Flow and the Block Settings drawer open -->

### Draft runs

A draft run has the banner **Not started yet — review the Planned Flow, then Start.**

**Planned Flow** draws the steps of the playbook from left to right.
It shows only the steps that run with the global settings you picked.
Each step shows its block, its name and a summary of what it does.

To change the settings of a step, select it.
The **Block Settings** drawer opens on the right.

- A required setting is marked **required**, and an optional one **optional**.
- **Reset** sets one setting back to its default, and **Use defaults** sets every setting of the step back.
- A setting that another step provides is read-only, with **Linked from step** and the name of that step.
- A step that runs a nested playbook has no settings of its own.
- Some settings allow only one of two options, such as **segments** or **n_hours**.
  While one is set, the other is unavailable.

To start the run, select **Start**, the round play button.
Manta checks the settings first.
If a step has settings that are not valid, **Start** is unavailable, and its tooltip names the steps to fix.
If the check on the server finds problems, the page lists each one, as the step, the setting and the message.
The list disappears after 10 seconds.

Manta keeps your draft runs in this browser, so they are still there when you reload the page.
To delete a draft run, point at it in the **Runs** panel and select **Delete run**.

### Started runs

Once a run has started, **Executed Flow** replaces **Planned Flow**.
Every step shows the status of the whole run, because Manta does not report a status for each step yet.
Select a step to see its settings, which are now read-only.

The log lists the messages of the whole run, in the order the run wrote them.
While the run is not finished, the page fetches the latest log every 10 seconds.

The web app cannot stop, rerun or delete a run that has started.

## Run statuses

| Status         | Meaning                                                                                      |
| -------------- | -------------------------------------------------------------------------------------------- |
| **Draft**      | The run is set up and not started. Only you can see it, in this browser.                     |
| **Queued**     | The run is waiting for a free slot, and starts once another run finishes.                    |
| **Pending**    | The run has a slot and has not started yet.                                                  |
| **Running**    | The run is running.                                                                          |
| **Completed**  | Every step finished.                                                                         |
| **Failed**     | A step stopped with an error. The log states the error.                                      |
| **Timed Out**  | The run took longer than Manta allows, and Manta stopped it.                                 |
| **Crashed**    | The service running the run stopped before the run finished.                                 |
| **Cancelling**, **Cancelled** | The run is being stopped, or was stopped, before it finished.                 |
| **Paused**     | The run is paused.                                                                           |

While any run in the list is not finished, Manta updates the statuses every 10 seconds.

## Limits

Manta limits how many unfinished runs you can have at once, counted over all of your projects.
At that limit, Manta does not start a new run and shows a message that says so.

Manta also runs a limited number of runs at once, for everyone together.
A run started beyond that number is **Queued** until another run finishes.

A run that takes longer than Manta allows is stopped, with the status **Timed Out**.
A run that crashed no longer counts toward your limit.

## Planned future work

The Manta team is considering these changes to the **Run** tab.
They are ideas rather than commitments, and they may change or be dropped.
To see the latest planning, check the [milestones on GitHub](https://github.com/manta-plan/manta/milestones).
The linked issues have the discussion.

- Start a run from a scenario, and record the scenario a run used ([#370](https://github.com/manta-plan/manta/issues/370)).
- Stop a run from its run page ([#538](https://github.com/manta-plan/manta/issues/538), [#99](https://github.com/manta-plan/manta/issues/99)).
- Show the status and progress of each step, and the log of each step ([#329](https://github.com/manta-plan/manta/issues/329), [#534](https://github.com/manta-plan/manta/issues/534)).
- Show nested and skipped steps in the flow ([#486](https://github.com/manta-plan/manta/issues/486)).
- Check settings while you edit them, not only when you select **Start** ([#485](https://github.com/manta-plan/manta/issues/485)).
- Add fields for settings that take a list, a dictionary or a coordinate ([#532](https://github.com/manta-plan/manta/issues/532)).
- Improve the flow view of a playbook ([#490](https://github.com/manta-plan/manta/issues/490)).
