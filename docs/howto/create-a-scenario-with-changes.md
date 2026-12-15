---
tags:
  - App users
description: Create a scenario in the web app, add changes to it from a table, a page, or the Scenarios panel, save it, and start another scenario from it.
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Create a scenario with changes

This guide shows how to create a [scenario](../user-guide/concepts.md#scenario) in the web app, add changes to it, save it to the project, and start a new scenario from the saved one.
You need a Manta account and a project that has a model.
The steps use **Croatia & Slovenia future energy plan**, the example project that Manta creates when you first sign in, whose model has the investment periods 2030, 2040, and 2050.

You create and change a scenario on the **Build** tab.
A change involves setting, multiplying, or adding to one numeric model attribute.
You add a change in one of three ways.
In each case, you will make the change in a the **Add a change** dialog box.

| To change | Start from |
| --- | --- |
| [The rows that a table shows](#change-the-rows-that-a-table-shows) | The pencil in a column header |
| [A group of entities](#change-a-group-of-entities) | **Change…**  in the top-right corner on a page, or **Add a change** on a draft |
| [One entity](#change-one-entity) | The pencil in a table cell, or beside an attribute on the page of the entity |

## Create a draft scenario

A scenario that you create is a draft at first.
A draft starts from another model scenario or the base case.
Manta keeps a draft in your browser until you save it to the project, so save it before you move to another browser or device.

1. On the **Projects** page, select **Croatia & Slovenia future energy plan**.
   Older accounts may still see **Example project**.
   The **Build** tab opens with the base case of the model.
2. In the **Scenarios** panel on the left, select the scenario that the new one starts from.
   Here that is **Base case**, which Manta already shows: the line above the directory tree reads "Showing: Base case".
3. Select **New scenario**, the `+` in the header of the **Scenarios** panel.
   The dialog **New scenario** names the scenario that the draft starts from.
4. Enter `Onshore wind cost reduction` in **Name** and, if you want one, a **Description**, then select **Create**.
   The panel lists the draft under **Base case**, with the badge **Draft** and "0 changes".

You can also create the scenario directly from **Add a change** dialog box, whenever you reach it, rather than pre-creating an empty one.

Until you save a draft, the tables, the map, and the charts show the values of the scenario that it starts from, here **Base case**.
The changes of the draft appear only as rows in the **Scenarios** panel.

## Change the rows that a table shows

The pencil in a column header adds one change for every row that the table shows, so filter the table down to the rows you want first.

1. In the directory tree on the left, select **Onshore Wind** under **Generator**.
   In the top right of the page, select **2050** as the **Investment period**.
   The table **Entities** shows 101 entities.
2. Select **Filter**, the funnel in the header of the column **Entity**, and enter `onwind-2050` in **Contains…**.
   The count above the table reads "32 of 101 entities".
   This lists all the onshore wind assets that are _built_ in 2050, as a subset of those that are _active_ in 2050.
   The kind of filter depends on the column.
    - A number column filters by **Min** and **Max**.
    - A text column with more than 40 distinct values, such as **Entity** here, filters by **Contains…**.
      Manta ignores case and reads `*` as any text, so `virtual_way*2050` finds `virtual_way/105893877:0-400 0 onwind-2050`.
    - Any other column filters by a list of checkboxes.

    A row stays in the table when it passes the filter of every column.

3. Select the pencil in the header of the column `capital_cost`.
   Its tooltip counts the rows: "Change capital_cost for the 32 rows shown, in a draft scenario".
   The dialog **Add a change** opens with the attribute of the column.
   **Applies to** reads "32 Generators", with the hint "The Generators the table showed in 2050, after its column filters. The change applies to each of them in every period."
   **Change** is on **Set** with the value that all the rows share, or with no value where they differ.
   It is on **Multiply** where a row holds a time series.
4. In **Scenario**, keep **Onshore wind cost reduction**, the draft that you created in the previous section.
   If you have no draft yet, **Scenario** reads **New scenario from Base case**, as in the screenshot below.
   In that case, enter `Onshore wind cost reduction` in **New scenario's name**.
5. Under **Change**, select **Multiply** and enter `0.7`.
   The table below shows the three operations.

    | Operation | Value | Result |
    | --- | --- | --- |
    | **Set** | `5` | Manta replaces the value with 5. |
    | **Multiply** | `1.3` | Manta multiplies the value by 1.3, which raises it by 30%. |
    | **Add** | `-2` | Manta adds −2 to the value, which lowers it by 2. |

    The line at the bottom of the dialog states the change and counts the entities: "capital_cost: multiply by 0.7 for 32 entities."
    Where some of those entities hold a time series for the attribute, the line also gives their number and says whether Manta replaces the series or changes it value by value.

    ![The dialog Add a change, opened from the pencil of the column capital_cost on the page Onshore Wind for 2050: Scenario reads New scenario from Base case, the new scenario's name is Onshore wind cost reduction, Applies to reads 32 Generators, and Change is on Multiply with 0.7.](../static/scenario-changes-dialog.webp)

6. Select **Add change**.
   The **Scenarios** panel lists the draft **Onshore wind cost reduction** under **Base case**, with the badge **Draft**.
   Under the draft, it lists "32 Generators chosen in the table for 2050 · capital_cost multiply by 0.7" with "32 entities".
   Manta now shows the draft, so the line above the directory tree reads "Showing: Base case › Onshore wind cost reduction (draft)".

Manta stores this change as the list of the names of those entities.
The list stays as it is when you change the filters or the period afterwards.
The change applies to each listed entity in every investment period, which is why this dialog has no field **Investment periods**.

## Change a group of entities

A change for a group applies to every entity of a component type, which you can narrow by carrier, location, and investment period.
When making the change, you will know how many entities are in the group, but won't be able to read the names of its entities directly.

1. Open the page of the group, here **Onshore Wind** under **Generator**, and select **2050** as the **Investment period**.
2. Select the pencil in the top-right corner of the page, **Change… (adds to Onshore wind cost reduction)**.
   With no draft shown, the pencil reads **Change… (in a draft scenario)**.
   The dialog **Add a change** opens with what the page shows.
   **Investment periods** has **2050** chosen.
   **Applies to** reads **Generator**, **Onshore Wind**, and **Any location**.
   The same dialog opens when you point at a draft in the **Scenarios** panel and select **Add a change**.
3. In **Attribute**, pick the attribute to change, such as `capital_cost`.
   The list has the numeric attributes that the matching entities store.
4. Under **Investment periods**, choose the periods, then whether the change applies to the entities built in them or to the entities active in them.
    - **Built in** takes the entities built in the periods chosen.
      **Before 2030** takes the assets built earlier that are still active in 2030.
    - **Active in** takes every entity that is active in the periods chosen.

    When you pick an attribute linked to an investment decision, such as `capital_cost`, `lifetime`, or `p_nom_max`, Manta defaults to selecting **Built in**.
    For any other attribute, such as `p_max_pu`, it defaults to **Active in**.
    Once you select one of the two yourself, Manta keeps your choice.
    You can choose several periods, from those in which the group has an entity.
    The hint under **Applies to** counts the entities that match: "32 entities at 32 locations match: every Generator Onshore Wind built in 2050."
    The change keeps the periods chosen here, whichever period the page shows later.

5. Under **Change**, select the operation and enter the value, then select **Add change**.
   Under the draft, the **Scenarios** panel lists the group, the change, and the number of entities, in the form "Generator Onshore Wind built in 2050 · capital_cost multiply by 0.7".

!!! note
    With **Active in**, **Multiply** and **Add** change a time series only in the time steps of the periods chosen.
    A value that an entity stores as a single, static number will change for _every_ period in which that entity is active.

## Change one entity

1. Open the page of a component type or of a carrier, such as **Onshore Wind**.
2. In the table **Entities**, point at the cell to change, such as `capital_cost` in the first row, and select the pencil that appears in the cell, **Change this value in a draft scenario**.
   The dialog opens with **Applies to** on **This entity**, the name of the entity, the attribute of the column, and **Set** with the current value.
   A cell that holds a time series has the pencil **Change this series in a draft scenario**, which opens the dialog on **Multiply** with no value.
   The cells of every column that holds one number per entity have a pencil.
3. Enter the new value.
   The line at the bottom of the dialog gives the value before and after the change, with "(default)" beside a value that the entity takes from the default of the attribute.
4. Select **Add change**.
   The **Scenarios** panel lists the change with the name of the entity, the attribute, and the two values.

The page of a single entity also has the same pencil for editing attributes.
Select a row of the table **Entities** to open the entity, then point at an attribute in the table **Attributes** and select the pencil beside its name.

A change to **This entity** has no field **Investment periods**.
To apply the change to every entity like this one, select **Matching entities** under **Applies to**.
**Applies to** then reads the component type, the carrier, and the location of the entity.
**Investment periods** shows the periods that the entity was built in or is active in.
To choose other periods, widen the carrier or the location first, for example to **Any location**.

## Review the changes of a draft

The **Scenarios** panel lists the changes of a draft in the order in which Manta applies them.
A later change to the same attribute of an entity starts from the result of the earlier one.
For example, a **Multiply** by 0.8 followed by a **Multiply** by 0.9 leaves an entity that both changes cover with 0.72 times its value.

Point at a change or at the draft in the panel to get its actions.

- To open what a change is about, select the change.
  Manta shows the draft and opens the page of the entity, the carrier, or the component type.
- To edit a change, select its pencil, **Edit the change**.
  The dialog **Edit change** has the fields of **Add a change** except **Scenario**, with the buttons **Save** and **Remove**.
- To remove a change, select its `×`, **Remove the change**.
- To rename the draft or to describe it, select **Rename or describe** on the draft.
- To delete the draft with all its changes, select **Delete the draft**.
  Manta asks you to confirm, because it cannot restore a deleted draft.

Currently, Manta disables **Add an entity…** and refuses to save a draft that already holds a new entity.
The [roadmap](../roadmap/index.md) lists the plans for scenarios.

## Save the scenario

1. Point at the draft in the **Scenarios** panel and select **Save to the project**.
   Manta writes the changes of the draft to the project.
2. Check the result in the **Scenarios** panel.
   Manta has replaced the draft with a scenario of the project, listed under **Base case**, and now shows that scenario.
   The panel counts one change for each attribute that the scenario changes, so a scenario whose changes are all to `capital_cost` reads "1 change".

A saved scenario is read-only.
You can now start a run from it, as [Start and follow a run](start-and-follow-a-run.md#start-a-run) describes.

Manta handles three kinds of draft differently:

- If the draft has no changes, **Save to the project** is disabled.
- If a **Multiply** or an **Add** finds no value to change on some entities, Manta leaves those entities out and gives their number under the list of scenarios, in the form "Saved “Onshore wind cost reduction”. 2 entities had no value to change and were left out."
- If the save holds more than about 2 MB of values, which a change to the time series of many entities can reach, Manta states its size and the time it takes, then waits for you to select **Save anyway** or **Cancel**.
  Manta refuses a save of more than 25 MB and asks you to narrow the changes to fewer entities and to save them in separate drafts.

## Inspect the saved changes

1. In the **Scenarios** panel, read the rows under the saved scenario.
   Each row is one attribute that the scenario changes, with the number of entities, "· series" where the changed values are time series, and the ratio of the new values to the old ones.
   With the one change from the column header, **Onshore wind cost reduction** has the row `capital_cost`, "32 entities", and "×0.7".
2. Select the row `capital_cost`.
   A drawer opens at the bottom of the page, with the scenario and the attribute as its title.
   The line above its table gives the number of entities, the unit, and which scenario each side is: "32 entities · currency/MW · before is Base case, after is Onshore wind cost reduction".
   The table has one row per entity, with the **Location**, the **Carrier**, the value **Before** and **After**, and their **Ratio**.
   Here the first row reads 118,819.8885 before and 83,173.9219 after.
   For time series, the table has **Changed rows**, the number of changed values, and their **Median ratio** in place of the two values.
3. Open the page **Onshore Wind** while Manta shows the saved scenario.
   The table **Entities** highlights every cell that the scenario changes.
   Point at a highlighted cell to read the earlier value, in a tooltip that starts "Changed by this scenario; Base case has".
   The table **Attributes** on the page of an entity highlights its changed values in the same way.

![The Build tab with the saved scenario Onshore wind cost reduction shown: the Scenarios panel lists its one change, capital_cost for 32 entities at ×0.7. The drawer at the bottom of the page lists each entity with its location, its carrier, its value before and after, and the ratio.](../static/scenario-changes-drawer.webp)

## Start a new scenario from a saved one

A new draft starts from the scenario that Manta shows, so show the saved scenario first.

1. In the **Scenarios** panel, select the saved scenario.
   The line above the directory tree reads "Showing: Onshore wind cost reduction".
2. Select **New scenario** in the header of the panel, enter a **Name**, and select **Create**.
   The dialog states that the draft starts from **Onshore wind cost reduction**.
   The panel lists the new draft under that scenario.
3. Add changes to the draft and save it, as in the sections above.
   Under the new scenario, the panel lists only the changes that it makes to **Onshore wind cost reduction**.

The dialog **Add a change** follows the same rule.
Its field **Scenario** lists every scenario and every draft of the project, but you can pick only **New scenario from Onshore wind cost reduction** or a draft that starts from that scenario.
The other entries are greyed out: the saved scenarios, which are read-only, and the drafts and new scenarios that start from another scenario.
To use one of those, show its scenario first.
