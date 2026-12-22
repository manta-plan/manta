---
tags:
  - App users
description: Run a playbook on a model in the web app and follow its status and log.
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Start and follow a run

This guide shows how to start a run of a [playbook](../user-guide/playbooks.md) in the web app and follow its status and log.
It assumes you have a Manta account and have prepared the scenario you want to run in the **Build** tab of the app.

!!! note "What the web app supports today"

    Currently, a run starts from a saved [scenario](../user-guide/concepts.md#scenario), or from the base case if you pick none.
    To run a draft scenario, save it to the project first.
    We plan to let you open a run's results from the **Run** tab and to run a finished run again.
    See the [table of stages](../roadmap/index.md#what-the-web-app-supports-today) for more information.

## Start a run

1. Open the **Run** tab of your project.
   Select **New run** in the top-right corner or select the `+` button at the top of the **Runs** pane on the left.
   The **New Run** panel opens on the left.
1. In **Scenario**, pick the saved scenario to start from.
   **Scenario** defaults to the base case.
1. In **Playbook**, pick a [playbook](../user-guide/playbooks.md).
   If the playbook has inputs, such as **Expansion Mode**, the panel shows them for you to set.
   You can also change them after you select **Create Run**.
1. Once you select **Create Run**, Manta creates the run as a draft and the run page appears, showing the steps of the playbook to be run as a flow diagram from left to right.
   Each step runs one [block](../user-guide/concepts.md#block), such as the block that solves the model.
1. To change the settings of a step, select the step on the canvas, then edit its settings below the canvas.
   A setting that the playbook sets for the step in advance is greyed out, because a run cannot change it.
   Our default playbooks have several pre-set settings to limit load on our servers.
   When a playbook _input_ sets a greyed-out setting, the note under the setting names that input, so you can change the input instead.
1. Select **Start run** to queue a run.
   Manta starts the run and adds it to the **Recent runs** table.

!!! note "Validating inputs"
    Manta checks the inputs and settings while you are typing.
    If it finds problems, they appear next to the problematic settings.
    If you're unsure what the default value is for a setting, you can select **Reset** at the setting level to return to it.
    Manta may also find issues after you select **Start run**, which appear as messages in the dialog box at the bottom of the page.

!!! note "Run limits"
    Manta limits how many of your runs can be queued or running at once, counted over all of your projects.
    At that limit, Manta does not start the run and shows a message that says so.
    Wait for one of your runs to finish, or [cancel one](#cancel-a-run), then select **Start run** again.

## Follow a run

The **Recent runs** table lists each run by the name of its playbook, with its status, the time you created it, and its duration.
Below the name, the table shows the short form of the run's unique ID, such as `1a2b3c4d`, and the run's scenario.
Manta names the results of a run on the **Inspect** and **Analyse** tabs by the same scenario, time, playbook, and short ID, so you can match a result to its run.
To copy the whole ID, select the copy button next to the short form.
The duration counts from when the run started, not from when you created it or queued it.
For a run that is still running, the duration is the time it has taken so far.
The counters above the table show the project's **Total Runs** and how many runs **Succeeded**, are **In Progress**, or **Failed**.

Manta runs a limited number of playbooks at once.
A run started beyond that number has the status **Queued** and starts once another run finishes.
It then has the status **Pending** while Manta prepares to start it, then **Running**.
While a run in the table is not finished, the statuses update on their own.

Manta also limits how long a run may take.
A run that takes longer is stopped and gets the status **Timed Out**, so you can tell it apart from a run that **Failed** for another reason.

If the process that runs a playbook stops before the run finishes, the run gets the status **Crashed** a few minutes later.
A crashed run no longer counts toward your limit, so you can start a new run in its place.
The new run [reuses the output](#follow-a-run) of each step that finished before the crash.

Manta reuses the output of a step when an earlier run already wrote it with the same block, settings, and input.
So when you run a playbook again with one setting changed, only the step with that setting and the steps after it run again.
In the steps of a run, a reused step is labelled **Reused**.
The label links to the run that wrote the output, as long as that run exists.

- To see the latest status of every run right away, select **Refresh**.
- To find a specific run, enter part of its playbook name, its scenario name, its data record name, or its run unique ID in the search box and press Enter.

## Cancel a run

You can cancel a run whose status is **Queued**, **Pending**, or **Running**.
A cancelled run has no result and cannot be resumed.
To finish it later, start a new run with the same settings, which reuses the output of each step that finished before you cancelled it, if that output is still available.
There are two ways to cancel a run:

- Select your run from the **Runs** section on the left and select **Cancel run** in the top-right corner.
- Find your run in the **Recent runs** table in the overall **Run Workspace** and select **Cancel run** in the **Details** column of the run.

Manta cancels a queued run at once.
Its status changes to **Cancelled**.
A run that had started has the status **Cancelling** while Manta shuts down the step it was running, then **Cancelled**.
A cancelling run still counts toward your limit, so wait for **Cancelled** before you start another run.

If the run finished before Manta could stop it, Manta shows a message that says so.
The run keeps its result.

## Read the log of a run

1. In the **Recent runs** table in the overall **Run Workspace**, select the arrow in the **Details** column of the run.
   The run's details open below it.
1. Here you'll see the run and project unique IDs (UUIDs), the current status of the run, and the log of each step.
   The **Playbook** log tab is open by default and shows the log messages of the playbook itself.
1. To read the log of one step, such as a solver log or the traceback of a failed block, select the tab with the name of its step.
   A skipped step and a step that runs a nested playbook have no log tab.
1. To fetch the latest lines of the log you have open, select **Refresh** in the details.

Each log lists its messages in the order the run wrote them, starting with the time the message was logged (e.g., `[2026-12-09 08:07:59 UTC]`).
