---
tags:
  - App users
description: Run a playbook on a model in the web app, and follow its status and log.
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Start and follow a run

This guide shows how to start a run of a [playbook](../user-guide/playbooks.md) in the web app, and follow its status and log.
You need a Manta account, the web address of your Manta app, and a project with a copy of the data record you want to run on.

!!! note "What the web app supports today"

    A run starts from a saved scenario of the data record, or from its base case, which is the default.
    A draft that you have not saved to the project is not in the list of scenarios.
    Manta refuses a run on a data record that the project has no copy of.
    Manta can create an **Example project** for you when you first sign in, with a copy of each example data record.
    A project you create in the web app has no copies.
    The web app shows the status of the whole run, not of each block, and does not show the models a run produced.

## Sign in

1. Open Manta in your browser.
   The sign-in page opens.
2. Enter your username and password, then select **Log In**.

The **Projects** page opens.
To sign out, select **Log out** in the top right corner of the **Projects** page.

## Open the Run tab

1. On the **Projects** page, select the project.
   Its **Model** tab opens.
2. Select the **Run** tab at the top of the page.

The **Runs** page opens, with the runs of this project.

## Start a run

1. Select **New run**.
   The **Create a new run** dialog opens.
2. In **Data record**, pick the data record to run on.
3. In **Scenario**, pick the saved scenario to start from.
   It starts on the base case. The text under it says whether the run starts from the base case or from the saved scenario, with its changes.
4. In **Playbook**, pick a playbook.
   The canvas shows its steps from left to right, set to the playbook's default settings.
5. If the playbook has inputs, such as **Expansion Mode**, set a value for each under **Playbook**.
   Each input starts at the default that the playbook gives it.
   The canvas shows only the steps that run with these values.
6. To change the settings of a step, select the step on the canvas, then edit its settings below the canvas.
   A setting that the playbook sets for the step is greyed out, because a run cannot change it.
   The solver's **Threads** setting is greyed out too when block containers have a CPU limit.
   If a playbook input sets it, the note under the setting names that input, so you can change the input instead.
7. Select **Create run**.

Manta checks the settings before it starts the run.
If it finds problems, the dialog lists every one of them, so you can fix them and select **Create run** again.
To start again from the playbook's defaults, select **Use playbook defaults**.
Once the settings pass the check, Manta starts the run and adds it to the **Recent runs** table.

Manta limits how many unfinished runs you can have at once, counted over all of your projects, whether each is queued or running.
At that limit, Manta does not start the run and shows a message that says so.
Wait for one of your runs to finish, or [stop one](#stop-a-run), then select **Create run** again.

## Follow a run

The **Recent runs** table lists each run with its scenario and its number among that scenario's runs, such as **Base case #2**, its status, the time you created it, and its duration.
The duration counts from when the run began to run, not from when you created it, so the time a run spent queued is not part of it.
For a run that is still running, the duration is the time it has taken so far.
The counters above the table show how many runs the project has, and how many are running, completed, or scheduled.

Manta runs a limited number of playbooks at once.
A run started beyond that number has the status **Queued**, and starts once another run finishes.
While a run in the table is not finished, the statuses update on their own.

Manta also limits how long a run may take.
A run that takes longer is stopped and has the status **Timed Out**, which tells it from a run that **Failed** for another reason.

A run whose service stopped before the run finished gets the status **Crashed** a few minutes later.
A crashed run no longer counts toward your limit, so you can start it again.

In the steps of a run, a step labelled **Reused** did not run its block: it took the output of an earlier run with the same block, settings, and input, and the label links to that run while it still exists.

- To see the latest status of every run right away, select **Refresh**.
- To list only runs with certain statuses, pick them from the **All statuses** list above the table.
- To find a specific run, enter part of its playbook name, a scenario name, a data record name or a run UUID in the search box, and press Enter.
  The search and the status filter apply together.

## Stop a run

You can stop a run that is queued, pending, or running.
A stopped run has no result and cannot be resumed, so start a new run if you need its result later.

1. In the **Recent runs** table, select **Stop** in the **Actions** column of the run.
   On the page of a run, **Stop** is in the top right corner.
2. In the **Stop Run** dialog, select **Stop run**.

Manta stops a queued run at once, and its status changes to **Cancelled**.
A run that had started has the status **Cancelling** while Manta shuts down the step it was running, and then **Cancelled**.
A cancelling run still counts toward your limit, so wait for **Cancelled** before you start another run.

If the run finished before Manta could stop it, Manta shows a message that says so, and the run keeps its result.

## Read the log of a run

1. In the **Recent runs** table, select the arrow in the **Actions** column of the run.
   Its details open below it.
2. Read the run UUID, the project UUID, the status, and the log of the run.
   The **Playbook** tab is open first, and it shows the messages of the playbook itself, without the messages of its blocks.
3. To read the log of one block, such as a solver log or the traceback of a failed block, select the tab with the name of its step.
   A skipped step and a step that runs a nested playbook have no tab.
4. To fetch the latest lines of the log you have open, select **Refresh** in the details.

Each log lists its messages in the order the run wrote them.
Each message starts with the time the run wrote it, in UTC, such as `[2026-12-09 08:07:59 UTC]`.
The run that comes with the **Example project** is the exception: its log has no times.
