---
tags:
  - App users
description: Go from the example model to a compared result, with a scenario, two runs, and a small dashboard.
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Run your first analysis

This guide shows how to answer a planning question in the web app, from a first look at the model to a dashboard that compares two results.
You need a Manta account and you will use the **Example project** that Manta creates when you first sign in.
The guide takes about 15 minutes, of which the two runs take about two minutes each.

The example project holds a model of the power system of Croatia and Slovenia, with 32 substations, hourly data for one weather year, and the investment periods 2030, 2040, and 2050.
In 2050 the model allows no CO2 emissions, so the cheapest system relies on solar power and storage.
You can see this in the already executed run that the example project comes with.
Croatia has a long Adriatic coast, but the base case builds almost no offshore wind.
The question is what the 2050 system looks like if offshore wind costs 40% less than the model assumes.

The work follows the four tabs of a project: **Build**, **Run**, **Inspect**, and **Analyse**.

## Look at the model

1. On the **Projects** page, select **Example project**.
   The **Build** tab opens on the page **All entities**, with the base case of the model.
2. Next to **Investment period**, select **2050**.
   The page now counts 1,163 entities, which are the assets that exist or can be built in 2050.
   The map shows the 32 locations of the model and the lines between them, and the chart shows the **Starting residual load**, the demand left after the existing wind and solar plants.
3. In the tree on the left, select **Generator**.
   The tiles show 3.81 GW of existing capacity, and name **Solar** as the largest carrier.
   The other 660 generators are candidates: assets with no capacity yet that a run can decide to build.
4. Under **Generator**, select **Offshore Wind (DC)**.
   The page lists 18 candidates and no existing plant, and the map shows the six offshore regions they belong to.
   The column `capital_cost` holds the yearly cost of building each one, about 310,000 per MW for those built in 2050.

![The Build tab with Offshore Wind (DC) open for 2050: six tiles, a table of 18 candidates, a map with the offshore regions along the Croatian coast, and a chart of hourly availability.](../static/first-analysis-build.webp)

Keep **2050** selected until you have saved the scenario in the next section.

## Create a scenario

A scenario is the model plus the changes you want to test.

1. With **Offshore Wind (DC)** open, select the pencil in the top right corner, **Change… (in a draft scenario)**.
   The dialog **Add a change** opens, and **Applies to** already reads **Generator**, **Offshore Wind (DC)**, and **Anywhere**, with "18 matching entities in 2050" below.
2. In **New scenario's name**, enter `Cheaper offshore wind`.
3. In **Attribute**, pick `capital_cost`.
4. Under **Change**, keep **Multiply** and enter `0.6`.
   The line below reads "capital_cost: multiply by 0.6 for 18 entities, counted in 2050."

   ![The dialog Add a change, with the scenario name Cheaper offshore wind, the attribute capital_cost, and Multiply set to 0.6 for 18 matching entities in 2050.](../static/first-analysis-change.webp)
5. Select **Add change**.
   The **Scenarios** panel lists **Cheaper offshore wind** with the badge **Draft** and one change.
   Manta keeps a draft in your browser, and a run cannot start from it.
6. Point at the draft in the **Scenarios** panel and select **Save to the project**.
   The badge disappears, and the scenario shows `capital_cost`, 18 entities, and ×0.6.

!!! warning "The change applies to the investment period shown"

    A change that matches entities by type or carrier reaches only those active in the investment period that the page shows when you save.
    With **2030** selected, this save changes 6 entities and not 18.
    You cannot remove a saved scenario in the web app, so check for **2050** before you save.

## Start the two runs

A run executes a [playbook](../user-guide/playbooks.md) on one scenario.
The playbook `capacity-expansion` decides which candidates to build at the lowest total cost.
You run it once on the base case and once on the scenario, with the same inputs, so the cost of offshore wind is the only difference between the two results.

1. Select the **Run** tab, then **New run**.
2. In **Scenario**, keep **Base case**.
3. In **Playbook**, pick `capacity-expansion`.
   Keep its inputs as they are: **Expansion Mode** `overnight`, **Period** 2050, and **Time Segments** 730.
   With these inputs the run plans the system of 2050 in one step, on 730 stretches of similar hours in place of 8,760 single hours.
4. Select **Create Run**.
   The run opens as a draft, with its two blocks under **Planned Flow**.
   ![The draft of a capacity-expansion run on the base case, with its three inputs, the blocks cluster and expansion_overnight under Planned Flow, and the round play button below.](../static/first-analysis-run.webp)
5. Select the round play button, **Start run**.
   The **Runs** panel lists the run as **Base case #2**, because the example project comes with one finished run of the base case.
6. Select **New run** again, pick **Cheaper offshore wind** in **Scenario** and `capacity-expansion` in **Playbook**, then create and start the run in the same way.
   You do not need to wait for the first run, because two of your runs can be active at once.

Each run moves from **Queued** to **Running** to **Completed**, and takes about two minutes.
To read the solver's log, open the run and select the tab `expansion_overnight` under **Logs**.
Stay on the **Run** tab until both runs are **Completed**.

!!! note "If Manta refuses the second run"

    Manta limits the number of unfinished runs each user can have, as [Start and follow a run](start-and-follow-a-run.md#start-a-run) describes.
    On an instance that allows one, start the second run when the first has completed.

## Inspect the results

The **Inspect** tab has the same pages as **Build**, with the results of a run added to the inputs.

1. Select the **Inspect** tab.
   The **Scenarios** panel now lists results in place of inputs.
2. Under **Cheaper offshore wind**, select **Cheaper offshore wind: Overnight capacity expansion (run …)**.
   The name ends with the first characters of the run's UUID.
3. Select **2050**, then **Generator** in the tree.
   The tiles that read **Starting** on **Build** now read **Actual**, and the table has the columns `p_nom_opt [MW]`, the capacity the run decided on, and **Generation in 2050 [TWh]**.
4. Under **Base case**, select the result of your own run, whose name also ends with **(run …)**, and read the same tiles.
5. For each result, select **Offshore Wind (DC)** in the tree to see its capacity.

![The Inspect tab with the Generator page of the scenario's result for 2050: 18.2 GW of actual total capacity, Solar as the largest carrier with 14.5 GW, and 13.2% curtailment.](../static/first-analysis-inspect.webp)

The table below shows the 2050 figures of the two results.

| Figure | Base case | Cheaper offshore wind |
| --- | --- | --- |
| Offshore Wind (DC), **Actual total capacity** | 388 MW | 2.13 GW |
| Generator, **Actual total capacity** | 24.5 GW | 18.2 GW |
| Generator, **Actual largest carrier** | Solar, 22.5 GW | Solar, 14.5 GW |
| Generator, **Curtailment** | 26.6% | 13.2% |
| Generator, mean price under **Market value** | 121.6 €/MWh | 109.1 €/MWh |

The run builds 1.7 GW more offshore wind and 8 GW less solar.
Offshore wind also produces at night and in winter, when solar plants produce little.
The base case covers those hours by building far more solar than it can use and storing part of the surplus, which is why it discards 26.6% of the available generation.
With cheaper offshore wind, half as much is discarded and the average price falls by 12.5 €/MWh.

## Compare the runs in a dashboard

The **Analyse** tab charts the results of runs in dashboards, and can show one run against another.

1. Select the **Analyse** tab, then **Energy system** under **Built-in** in the **Dashboards** panel.
   The dashboard shows the latest run of the base case.
2. Next to **Result**, select **Latest Base case**, then **Cheaper offshore wind**, then **Latest**.
   Manta keeps the built-in dashboard as it is and opens a copy of your own, **Energy system (copy)**.
3. Next to **Compare with**, select **None**, then **Base case**, then **Latest**.
   Every element now shows the scenario, with its difference from the base case.
   On the tab **Investment decisions**, **Total generation capacity in the last period** reads 22.4 GW, 7.4 less than the base case.
   The 2050 row of the table **Installed capacity per investment period** shows `solar` at 14.5 GW (−8), `offwind-dc` at 2.1 GW (+1.7), and `battery` at 2 GW (−1.1).
4. Select **Edit layout**, and change the name at the top to `Offshore wind cost`.
5. In the **Elements** panel, select **New note**.
   Manta adds an empty note at the end of the tab.
   Write your finding in it, in Markdown, and press Esc to finish.
6. Select **Done**.
7. Select **Freeze**, then **Freeze** in the dialog.
   The dialog names the two runs that the frozen copy keeps: **Cheaper offshore wind #1** and **Base case #2**.

![The dashboard Offshore wind cost on the tab Investment decisions, with Result set to the scenario and Compare with set to the base case: 22.4 GW of generation capacity, 7.4 less than the base case.](../static/first-analysis-analyse.webp)

The frozen dashboard opens, named **Offshore wind cost** with the date.
It keeps showing these two runs when you run either scenario again, while the live dashboard follows the latest run of each.
To save it as a PDF, select **Export PDF**.

You now have a scenario, the two runs that test it, and a frozen dashboard that states the result: at 60% of its assumed cost, offshore wind replaces 8 GW of solar in the 2050 system and lowers the average price.
