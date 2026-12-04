<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Inspect tab

The **Inspect** tab shows the results of one run beside the inputs of the model.
It has the same level pages as the [Build tab](build.md), with the results added to the figures, the table, the map and the charts.

!!! info "Written for the Manta MVP"

    This page describes the MVP of the Manta web app.
    If your Manta is newer, some controls and screenshots may differ from what you see.

The [Build tab page](build.md#level-pages) describes the level pages, the table, the map and the chart drawer.
This page describes only how the **Inspect** tab differs.

<!-- screenshot: user-guide/pages/inspect-overview.png | The Inspect tab on the All entities page, with a run result shown and result figures highlighted -->

## Pick a result

The **Scenarios** panel on the **Inspect** tab has the label **Results**.
Each scenario shows how many run results it has.

To list the results of a scenario, select the arrow beside it.
Each result has a short name, such as **Myopic**, and the number of result attributes it has.
To show a result on the pages, select it.
The line at the top of the record tree, **Showing**, then names the scenario and the result.

Until you pick a result, the pages show the inputs only, and the result figures show **Needs a run result**.
Draft scenarios are not listed on the **Inspect** tab.

When you switch from **Inspect** to **Build**, the **Build** tab shows the scenario of the result you were looking at.
When you switch between the two tabs, the same level page stays open.

## What the results add

The level pages are read-only on the **Inspect** tab: the buttons to change a draft scenario are not there.
Values that come from the results are shown in the accent colour.

| Part of the page | What the results add                                                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Head             | **Inputs from** also names the result, as **results of** and its name.                                                          |
| Figures          | Capacities show the optimised capacity, labelled **Actual** instead of **Starting**. Figures such as **Curtailment**, **Market value**, **Stored energy** and **Capacity factor** get values. |
| Table            | Columns for the optimised capacity and the dispatch. On a location page, the optimised generation capacity and the marginal price. On an entity page, the result attributes after the inputs. |
| Map              | Region shading by utilisation or mean price, and line colouring by loading.                                                     |
| Chart drawer     | The statistics under **Run results**, such as **Dispatch by carrier**, **Price duration curve** and **State of charge**.           |

If the result has no values for a map layer, its legend states **none in this run result**.

<!-- screenshot: user-guide/pages/inspect-map.png | The map on the Inspect tab with region shading by mean price -->

## Export

**Download CSV** in the chart drawer saves the data of the chart as a CSV file.
The table and the map have no export.

## Planned future work

The Manta team is considering these changes to the **Inspect** tab.
They are ideas rather than commitments, and they may change or be dropped.
To see the latest planning, check the [milestones on GitHub](https://github.com/manta-plan/manta/milestones).
The linked issues have the discussion.

- Compare the results of two runs, or a result with its inputs ([#104](https://github.com/manta-plan/manta/issues/104)).
- Export results in standard formats, such as CSV ([#100](https://github.com/manta-plan/manta/issues/100)).
- Open the results of a run from its run page.
- Offer only the investment periods that have results ([#399](https://github.com/manta-plan/manta/issues/399), [#545](https://github.com/manta-plan/manta/issues/545)).
- Show the results in the right section of the chart drawer ([#526](https://github.com/manta-plan/manta/issues/526)).
- Add a guided tour of the **Inspect** tab ([#450](https://github.com/manta-plan/manta/issues/450)).
