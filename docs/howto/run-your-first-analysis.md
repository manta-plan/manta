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
You need a Manta account and will use **Croatia & Slovenia future energy plan**, the example project that Manta creates when you first sign in.

The example project holds a model of the power system of Croatia and Slovenia, with 32 substations, hourly data for one weather year, and the investment periods 2030, 2040, and 2050.
In 2050 the model allows no CO2 emissions, so the cheapest system must rely on renewable energy and storage.
Croatia has a long Adriatic coast, but the base case builds almost no offshore wind, opting instead for solar power.
A question we may want to ask is: what would the 2050 system look like if offshore wind costs 40% less than the model assumes?

The example project already answers a milder version of this question.
It comes with the scenario **Low Cost Offshore Wind**, which makes all offshore wind 30% cheaper to build, and completed runs for the base case and this scenario.
In this guide, you build the 40% scenario and its two runs yourself, and you can look at the finished results whenever you want to see what a page shows before your own runs complete.

In this guide, you will follow the four tabs of a project: **Build**, **Run**, **Inspect**, and **Analyse**.

## Look at the model

1. On the **Projects** page, select **Croatia & Slovenia future energy plan**.
   Older accounts may still see **Example project**.
   The **Build** tab opens on the page **All entities**, with the base case of the model.
   The map shows the 32 locations of the model, the lines between them, and the existing assets.
   These assets are grouped together until you zoom in.
2. In the top-right of the page, select **2050** as the **Investment period**.
   The page now counts only the entities that exist or can be built in 2050.
   The chart below shows the **Starting residual load**, the remaining demand after accounting for dispatch from today's power plants modelled as still present in 2050.
   The chart can be changed to show other statistics, which combine different input attributes, or individual attributes such as the capacity factor profiles of renewable power plants (`p_max_pu` in PyPSA).
   A chart of lines over time can also be shown as a **Duration curve**, which sorts the values from highest to lowest.
3. The tiles above the table and map give high-level figures for the selected part of the tree,
   such as the peak load and number of active assets (a.k.a. "entities") in the model.
   In the directory tree on the left, select **Generator** under **Entities**.
   The tiles change accordingly, now showing today's generation capacity still available in 2050 and the largest contributor to that (here, **Solar**).
   The table below the tiles lists the individual generators: existing assets and asset candidates, which have no capacity yet and which a run can decide to build.
4. Back to the directory tree on the left, select **Offshore Wind (DC)** under **Generator**.
   The table now lists 18 candidates and no existing plant; the map matches the table and highlights only the six offshore regions those candidates belong to.
   In the table, the column `capital_cost` holds the yearly cost of building each one, per MW.

![The Build tab with Offshore Wind (DC) open for 2050: six tiles, a table of 18 candidates, a map with the offshore regions along the Croatian coast, and a chart of hourly availability.](../static/first-analysis-build.webp)

!!! rai "Ask Rai about new terms"

    Rai, Manta's assistant, answers questions from the documentation and from your own runs.
    To open it, select **Ask Rai** in the top-right corner of the page.
    When a term on the page is new to you, ask Rai about it, for example "What is a candidate, and how does it differ from an existing asset?"

## Create a scenario

A scenario is a variation on the base model.
You can make multiple model variations within a single scenario and create several scenarios.
Here, we will just vary one input attribute.
The **Scenarios** panel already lists **Low Cost Offshore Wind**.
Select its change to see how it is made: it multiplies `capital_cost` by 0.7 for all 84 offshore wind candidates, AC, DC and floating, built in 2030, 2040 or 2050.
The scenario you create here changes only **Offshore Wind (DC)**, by a larger cut.

1. With **Offshore Wind (DC)** open and **2050** as the **Investment period**, select the pencil in the top right corner of the page, **Change… (in a draft scenario)**.
   The dialog **Add a change** opens, and **Applies to** already reads **Generator**, **Offshore Wind (DC)**, and **Any location**.
   Above it, **Investment periods** is on **Built in** with **2050** chosen, so the change applies to the offshore wind entities built in 2050.
   The hint under **Applies to** gives their count and what they match on: "6 entities at 6 locations match: every Generator Offshore Wind (DC) built in 2050".
   The dialog defaults to the investment period the page shows.
   You can choose to change this in the dialog.
   Whatever period chosen when you add the change will then be fixed; selecting another period on the main page later doesn't modify it.
2. In **New scenario's name**, enter `Cheaper Offshore Wind (DC)`.
3. In **Attribute**, pick `capital_cost`.
4. Under **Change**, select **Multiply** and enter `0.6`.
   The line below repeats that count: "capital_cost: multiply by 0.6 for 6 entities."

   ![The dialog Add a change, with the scenario name Cheaper Offshore Wind (DC), Investment periods on Built in 2050, the attribute capital_cost, and Multiply set to 0.6.](../static/first-analysis-change.webp)
5. Select **Add change**.
   The **Scenarios** panel lists **Cheaper Offshore Wind (DC)** with the badge **Draft** and one change.
   Manta keeps a draft only in your browser cache - you will need to actively save it if you want the scenario to be available in future sessions.
   Until it is saved, you also can't schedule a run from a scenario.
6. Point at the draft in the **Scenarios** panel and select **Save to the project**.
   Manta saves the change for the entities built in 2050.
   The scenario is now locked in and shows "1 change".
   If you click on that change under the scenario name, it will open a table showing you the changed rows of data and their new values.
   ![The Build tab with the saved scenario Cheaper Offshore Wind (DC) shown: the Scenarios panel lists its one change, capital_cost for 6 entities at ×0.6. The drawer at the bottom of the page lists each entity with its location, its carrier, its value before and after, and the ratio.](../static/first-analysis-saved-change.webp)

!!! note
    An entity's `capital_cost` holds one value for every investment period, so a change for 2050 applies to the entities built in 2050.
    The candidates built in 2030 and 2040 are still active in 2050, but the model can't add capacity to them in 2050, so the change leaves them as they are.
    To change them too, choose their periods under **Investment periods**.
    **Before 2030** takes the assets built before the first period.
    It will only be visible to select when the chosen technology carrier has any entities matching that period.
    For an attribute that applies while an asset runs, such as `p_max_pu`, switch to **Active in**: the change then applies to every entity active in the periods chosen, and changes a time series only in their snapshots.

## Start the two runs

A run executes a [playbook](../user-guide/playbooks.md) on one scenario.
The playbook **Long-term planning** (`capacity-expansion`) decides which asset candidates to build at the lowest combined operating and investment cost.
Here, we will start one run on the base case and one on the newly created scenario, with the same inputs, so the cost of offshore wind is the only difference between the two results.

!!! rai "Ask Rai to choose a playbook"

    Rai can help you choose the playbook and its inputs.
    Ask "Which playbook should I use to decide what to build?", and Rai compares the playbooks that a run can execute.
    Ask "What do Expansion Mode, Period and Time Segments mean? What else can I set?" for the inputs of **Long-term planning** and the settings of its blocks.

1. Select the **Run** tab, then **New run** (in the top right of the page or the `+` button in the "Runs" section on the left).
2. In **Scenario**, keep **Base case**.
3. In **Playbook**, pick **Long-term planning**.
   Keep its inputs as they are: **Expansion Mode** `overnight`, **Period** 2050, and **Time Segments** 730.
   With these inputs the run plans the end-state of the system for 2050 in one step, on 730 stretches of grouped, consecutive hours in place of 8,760 single hours.
   For more details on time segmentation, see the PyPSA documentation on [time series aggregation](https://docs.pypsa.org/latest/examples/time-series-aggregation).
4. Select **Create Run**.
   The run opens as a draft, with its two steps under **Planned Flow**.
   Here, the initial inputs can be updated and, by clicking on each step, you can update block-level configuration.
   In this example, we will not update this configuration.
   ![The draft of a Long-term planning run on the base case, with its three inputs and the blocks cluster and expansion_overnight under Planned Flow.](../static/first-analysis-run.webp)
5. Select **Start run**, at the top right of the page.
   The **Runs** panel lists this run as **Long-term planning**, with **Base case** and the time you started it below the name.
6. Select **New run** again, pick **Cheaper Offshore Wind (DC)** in **Scenario** and **Long-term planning** in **Playbook**, then create and start the run in the same way.
   You do not need to wait for the first run, because two of your runs can be active at once.

Each run moves from **Queued** to **Running** to **Completed**.
To read the solver's log, open the run and scroll down to the **Logs** section in the bottom panel on the page, then select the `expansion_overnight` tab.
The runs will take some minutes to complete.
Once completed, you can view the results on the **Inspect** and **Analyse** tabs, as the next two sections describe.
While you wait, you can already explore these pages with the two finished runs that the example project comes with, one of **Base case** and one of **Low Cost Offshore Wind**.
These ran **Long term + short term planning**, which adds a rolling horizon dispatch of 2050 after the capacity expansion, so their results include a dispatch step that your runs will not have.

!!! note "If Manta refuses the second run"

    Manta limits the number of unfinished runs each user can have, as described in the ["Start and follow a run" how-to](start-and-follow-a-run.md#start-a-run).
    If Manta shows the message "Active run limit reached", wait for the first run to be completed before starting the next one.

!!! rai "Ask Rai to check the runs"

    When both runs have completed, Rai can check them.
    Rai names a run by its scenario and the short form of its unique ID, such as "Base case (1a2b3c4d)", which the run page also shows.
    Ask "Did both runs use the same inputs?" to confirm that the scenario is the only difference between them.
    Ask "Did the solver find an optimum in my latest Base case run?", and Rai reads the end of the log of `expansion_overnight`, where the solver reports it.

## Inspect the results

The **Inspect** tab has the same pages as **Build**, with the results of a run added.

1. Select the **Inspect** tab.
   The **Scenarios** panel on the left now lists results in place of inputs.
2. Under **Cheaper Offshore Wind (DC)**, select your run, then select **Overnight capacity expansion** below it.
   Manta lists each run of a scenario by the date and time you started it, with its playbook and the short form of its unique ID.
   A run lists one result for each of its blocks that wrote one.
3. Select **Generator** under **Entities** in the directory tree on the left and **2050** as the **Investment period** on the top-right of the page.
   The tiles along the top showed starting conditions on the **Build** tab; now they show the headline results of the run.
   The table also now has columns for result attributes, such as `p_nom_opt [MW]`, the optimal capacity of each generator, and **Generation in 2050 [TWh]**, the sum of its optimal dispatch over the year.
4. Select **Offshore Wind (DC)** under **Generator** in the directory tree on the left to update the tiles to show the overall installed capacity of this technology group.
5. Back in the **Scenarios** panel, switch to the result of your run under **Base case** and read the same tiles, to compare the difference in installed capacity.
   Your run is the first one in the list, above the finished run that the example project comes with, because the newest run comes first.

![The Inspect tab with the Generator page of the scenario's result for 2050: tiles with the actual total capacity, Solar as the largest carrier, and the curtailment.](../static/first-analysis-inspect.webp)

The table below compares the 2050 figures of the scenario's result with those of the base case.

| Figure | Cheaper Offshore Wind (DC), against the base case |
| --- | --- |
| Offshore Wind (DC), **Actual total capacity** | About five times as much |
| Generator, **Actual total capacity** | About a quarter less |
| Generator, **Actual largest carrier** | Still Solar, with about a third less |
| Generator, **Curtailment** | About half |
| Generator, mean price under **Market value** | About 10% lower |

As expected given such a large reduction in capital cost, the run builds several times more offshore wind.
This is offset by about a third less solar capacity.
You can see how this affects dispatch throughout the year by navigating to the chart below the table and selecting **Dispatch** from the dropdown in the **statistics** tab.
With such cheap offshore wind, there is less overall curtailment and the market value of generated electricity falls by about 10%.

!!! rai "Ask Rai to compare the costs"

    To compare the total cost of the two systems, ask Rai "Which run had the lower objective?"
    Rai reads the objective, the total cost that the solver minimised, from the solver's log of each run.
    The scenario's objective is the lower one, because it could build the system of the base case and pay less for it.

## Compare the runs in a dashboard

The **Inspect** tab is useful for getting fine-grained information about your runs.
The **Analyse** tab is useful for creating dashboards to communicate insights to stakeholders, including comparing run results side-by-side.

1. Select the **Analyse** tab, then **Energy system** under **Built-in** in the **Dashboards** panel on the left.
   The dashboard defaults to showing the latest run of the base case.
2. Select the **Energy balance** tab, which charts aggregated energy flows.
   These are generally annual balances but the **Electricity balance in one week** chart, along with the **Week** slider at the top, shows how the base case gets through winter: solar supplies most of the electricity each day, batteries charge around midday and discharge overnight.
   On the **Dispatch decisions** tab, **Curtailed share of available energy** shows how much of the available wind and solar generation the base case discards.
   This is the pattern that cheaper offshore wind could change.
3. Open the **Result** dropdown at the top of the dashboard, which reads **Latest Base case**, and choose the latest result of **Cheaper Offshore Wind (DC)**.
   Manta keeps the built-in dashboard as it is and opens a copy of your own, **Energy system (copy)**.
4. In your copy, open the **Compare with** dropdown, which reads **None**, and choose the latest result of **Base case**.
   Every element now shows the scenario run results, with its difference from the base case.
   On the tab **Investment decisions**, the **Total generation capacity in the last period** tile shows that this scenario has about a quarter lower nameplate capacity installed than in the base case.
   Lower down, the 2050 row of the table **Installed capacity per investment period** shows `offwind-dc` up several times, and `solar` and `battery` each down by about a third.
5. Select **Edit layout** in the top-right corner of the page, and change the name at the top to `Offshore wind cost`.
6. In the **Elements** panel on the left, select **New note**.
   Manta adds an empty note at the end of the tab.
   You can write your findings in it, in Markdown, and press Esc to finish.
7. Select **Done** in the top-right corner of the page.
8. Select **Freeze** and **Freeze** the dashboard in its current state from the opened dialog.
   The dialog names the two runs that the frozen copy keeps.
   Each name has the run's scenario, the time you started it, its playbook, the block that wrote the result, and its short ID, such as **Base case, Dec 16, 14:05 (Long-term planning, Overnight capacity expansion, 1a2b3c4d)**.

![The dashboard Offshore wind cost on the tab Investment decisions, with Result set to the scenario and Compare with set to the base case: total generation capacity about a quarter lower than in the base case.](../static/first-analysis-analyse.webp)

A frozen dashboard appears in the left **Dashboards** panel with a lock symbol, its name, and the date it was frozen.
It is no longer editable; it won't change as you conduct further runs.
This means you can safely share this dashboard with stakeholders.
To save it as a PDF, select **Export PDF** in the top-right corner of the page.

You now have a scenario, the two runs that test it, and a frozen dashboard that states the result: at 60% of its assumed cost, offshore wind replaces about a third of the solar in the 2050 system and lowers the average price of generated electricity.
To extend this, you could compare your result with the overnight capacity expansion result of the example project's **Low Cost Offshore Wind** run, which cuts the cost of every kind of offshore wind by less, or try running with a different playbook, perhaps one that runs a perfect-foresight capacity expansion across all investment periods.
