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

The example project holds a model of the power system of Croatia and Slovenia, with 32 substations, hourly data for one weather year, and the investment periods 2030, 2040, and 2050.
In 2050 the model allows no CO2 emissions, so the cheapest system relies on solar power and storage.
Croatia has a long Adriatic coast, but the base case builds almost no offshore wind.
The question is what the 2050 system looks like if offshore wind costs 40% less than the model assumes.

The work follows the four tabs of a project: **Build**, **Run**, **Inspect**, and **Analyse**.

## Look at the model

1. On the **Projects** page, select **Example project**.
   At your first sign-in, Manta first shows the dialog **Welcome to the Manta beta**, which lists the limits of the instance; select **Got it** to close it.
   The **Build** tab opens on the page **All entities**, with the base case of the model.
2. Next to **Investment period**, select **2050**.
   The page now counts only the entities that exist or can be built in 2050.
   The map shows the 32 locations of the model and the lines between them.
   The chart below shows the **Starting residual load**, the demand left after the dispatch from today's power plants modelled as still present in 2050.
   The chart can be changed to show other statistics, which combine different input attributes, or individual attributes such as the capacity factor profiles of renewable power plants (`p_max_pu` in PyPSA).
3. In the tree on the left, select **Generator**.
   The tiles along the top of the dashboard give high-level figures for the selected part of the tree, such as the existing capacity still available in 2050 and its largest carrier, here **Solar**.
   The table below the tiles lists the individual generators: existing assets and asset candidates, which have no capacity yet and which a run can decide to build.
4. Under **Generator**, select **Offshore Wind (DC)**.
   The page lists 18 candidates and no existing plant; the map now highlights only the six offshore regions they belong to.
   The column `capital_cost` holds the yearly cost of building each one, per MW.

![The Build tab with Offshore Wind (DC) open for 2050: six tiles, a table of 18 candidates, a map with the offshore regions along the Croatian coast, and a chart of hourly availability.](../static/first-analysis-build.webp)

## Create a scenario

A scenario is the model plus the changes you want to test.

1. Check that **Investment period** still shows **2050**, and with **Offshore Wind (DC)** open, select the pencil in the top right corner, **Change… (in a draft scenario)**.
   The dialog **Add a change** opens, and **Applies to** already reads **Generator**, **Offshore Wind (DC)**, and **Anywhere**, with "18 matching entities in 2050" below.
2. In **New scenario's name**, enter `Cheaper offshore wind`.
3. In **Attribute**, pick `capital_cost`.
4. Under **Change**, keep **Multiply** and enter `0.6`.
   The line below reads "capital_cost: multiply by 0.6 for 18 entities, counted in 2050."

   ![The dialog Add a change, with the scenario name Cheaper offshore wind, the attribute capital_cost, and Multiply set to 0.6 for 18 matching entities in 2050.](../static/first-analysis-change.webp)
5. Select **Add change**.
   The **Scenarios** panel lists **Cheaper offshore wind** with the badge **Draft** and one change, for "18 entities counted in 2050".
   Manta keeps a draft in your browser, and a run cannot start from it.
6. Point at the draft in the **Scenarios** panel and select **Save to the project**.
   Manta saves the change for the entities it counted in 2050, whichever investment period the page shows at that moment.
   The badge disappears, and the scenario shows `capital_cost`, 18 entities, and ×0.6.

## Start the two runs

A run executes a [playbook](../user-guide/playbooks.md) on one scenario.
The playbook `capacity-expansion` decides which asset candidates to build at the lowest combined operating and investment cost.
You start one run on the base case and one on the scenario, with the same inputs, so the cost of offshore wind is the only difference between the two results.

1. Select the **Run** tab, then **New run**.
2. In **Scenario**, keep **Base case**.
3. In **Playbook**, pick `capacity-expansion`.
   Keep its inputs as they are: **Expansion Mode** `overnight`, **Period** 2050, and **Time Segments** 730.
   With these inputs the run plans the system of 2050 in one step, on 730 stretches of grouped, consecutive hours in place of 8,760 single hours.
   For more details, see the PyPSA documentation on [time series aggregation](https://docs.pypsa.org/latest/examples/time-series-aggregation).
4. Select **Create Run**.
   The run opens as a draft, with its two blocks under **Planned Flow**.
   ![The draft of a capacity-expansion run on the base case, with its three inputs and the blocks cluster and expansion_overnight under Planned Flow.](../static/first-analysis-run.webp)
5. Select **Start run**, at the top right of the run.
   The **Runs** panel lists the run as **Base case #2**, because the example project comes with one finished run of the base case.
6. Select **New run** again, pick **Cheaper offshore wind** in **Scenario** and `capacity-expansion` in **Playbook**, then create and start the run in the same way.
   You do not need to wait for the first run, because two of your runs can be active at once.

Each run moves from **Queued** to **Running** to **Completed**.
To read the solver's log, open the run and select the tab `expansion_overnight` under **Logs**.
While you wait, you can look at the result of the run the example project comes with, **Base case #1**, on the **Inspect** and **Analyse** tabs, as the next two sections describe.
Go on with them once both of your runs are **Completed**.

!!! note "If Manta refuses the second run"

    Manta limits the number of unfinished runs each user can have, as [Start and follow a run](start-and-follow-a-run.md#start-a-run) describes.
    On an instance that allows one, start the second run when the first has completed.

## Inspect the results

The **Inspect** tab has the same pages as **Build**, with the results of a run added to the inputs.

1. Select the **Inspect** tab.
   The **Scenarios** panel now lists results in place of inputs.
2. Under **Cheaper offshore wind**, select **Cheaper offshore wind: Overnight capacity expansion (run …)**.
   The name ends with the first characters of the run's identifier.
3. Select **Generator** in the tree.
   **Investment period** already shows **2050**, because the run solved only that period, and Manta greys out 2030 and 2040.
   The tiles along the top showed starting conditions on the **Build** tab; now they show the headline results of the run.
   The table also has columns for result attributes, such as `p_nom_opt [MW]`, the optimal capacity of each generator, and **Generation in 2050 [TWh]**, the sum of its optimal dispatch over the year.
4. In the **Scenarios** panel, under **Base case**, select the result of your own run, whose name also ends with **(run …)**, and read the same tiles.
5. For each result, select **Offshore Wind (DC)** in the tree to see its capacity.

![The Inspect tab with the Generator page of the scenario's result for 2050: tiles with the actual total capacity, Solar as the largest carrier, and the curtailment.](../static/first-analysis-inspect.webp)

The table below compares the 2050 figures of the scenario's result with those of the base case.

| Figure | Cheaper offshore wind, against the base case |
| --- | --- |
| Offshore Wind (DC), **Actual total capacity** | About five times as much |
| Generator, **Actual total capacity** | About a quarter less |
| Generator, **Actual largest carrier** | Still Solar, with about a third less |
| Generator, **Curtailment** | About half |
| Generator, mean price under **Market value** | About 10% lower |

The run builds several times as much offshore wind and about a third less solar.
Offshore wind also produces at night and in winter, when solar plants produce little, as the chart on the **Build** tab shows when you compare the `p_max_pu` profiles of **Offshore Wind (DC)** and **Solar**.
The base case covers those hours by building far more solar than it can use.
It stores part of the surplus generation but still discards about a quarter of the available generation.
With cheaper offshore wind, about half as much is discarded and the average price falls by about 10%.

## Compare the runs in a dashboard

The **Analyse** tab charts the results of runs in dashboards, and can show one run against another.

1. Select the **Analyse** tab, then **Energy system** under **Built-in** in the **Dashboards** panel.
   The dashboard shows the latest run of the base case.
2. Select the tab **Energy balance**, which opens on week 1, in January.
   The chart **Electricity balance in one week** shows how the base case gets through winter: solar supplies most of the electricity each day, batteries charge around midday and discharge overnight.
   On the tab **Dispatch decisions**, **Curtailed share of available energy** shows how much of the available wind and solar generation the base case discards.
   This is the pattern that cheaper offshore wind could change.
3. Open the **Result** menu, which reads **Latest Base case**, and choose the latest result of **Cheaper offshore wind**.
   Manta keeps the built-in dashboard as it is and opens a copy of your own, **Energy system (copy)**.
4. Open the **Compare with** menu, which reads **None**, and choose the latest result of **Base case**.
   Every element now shows the scenario, with its difference from the base case.
   On the tab **Investment decisions**, **Total generation capacity in the last period** is about a quarter lower than in the base case.
   The 2050 row of the table **Installed capacity per investment period** shows `offwind-dc` up several times, and `solar` and `battery` each down by about a third.
5. Select **Edit layout**, and change the name at the top to `Offshore wind cost`.
6. In the **Elements** panel, select **New note**.
   Manta adds an empty note at the end of the tab.
   Write your finding in it, in Markdown, and press Esc to finish.
7. Select **Done**.
8. Select **Freeze**, then **Freeze** in the dialog.
   The dialog names the two runs that the frozen copy keeps: **Cheaper offshore wind #1** and **Base case #2**.

![The dashboard Offshore wind cost on the tab Investment decisions, with Result set to the scenario and Compare with set to the base case: total generation capacity about a quarter lower than in the base case.](../static/first-analysis-analyse.webp)

The frozen dashboard opens, named **Offshore wind cost** with the date.
It keeps showing these two runs when you run either scenario again, while the live dashboard follows the latest run of each.
To save it as a PDF, select **Export PDF**.

You now have a scenario, the two runs that test it, and a frozen dashboard that states the result: at 60% of its assumed cost, offshore wind replaces about a third of the solar in the 2050 system and lowers the average price.
