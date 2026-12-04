<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Build tab

The **Build** tab shows the input model of a project: its entities, locations and time series, on a map, in tables and in charts.
It is also where you sketch draft scenarios, which are changes to the model that Manta keeps in your browser.

!!! info "Written for the Manta MVP"

    This page describes the MVP of the Manta web app.
    If your Manta is newer, some controls and screenshots may differ from what you see.

The **Build** tab shows the inputs of one scenario at a time, never the results of a run.
The [Inspect tab](inspect.md) shows the same pages with the results of a run added.
The [concepts page](../concepts.md) defines model, scenario and data record.

<!-- screenshot: user-guide/pages/build-overview.png | The Build tab on the All entities page, with the sidebar, figures, table, map and chart drawer -->

## Sidebar

The sidebar has two panels, one above the other.
To change how much space each one takes, drag the line between them.

### Scenarios panel

The **Scenarios** panel lists the scenarios of the data record, each one below the scenario it starts from.
To show a scenario on the pages, select it.
The scenario shown is part of the address of the page, as `?scenario=`.

Each row shows, beside the name of the scenario, either **Base** or the number of changes it makes.
To list the changes, select the arrow beside the scenario.
To see a change in detail, select it, and the [change drawer](#change-drawer) opens at the bottom of the page.

The scenarios saved in the data record are read-only.
To try a change of your own, make a [draft scenario](#draft-scenarios).

### Record tree

The record tree lists everything in the data record, in two branches.

- **Entities** groups the entities by component type, then by carrier.
- **Locations** groups the entities by location, then by bus.

To open the page of a branch or an entity, select its row, or move to it with the arrow keys and press Enter.
A folder lists at most 80 entities.
If it has more, its last row is **_n_ more in the table**, which opens the page of the folder, with all the entities in its table.

The line at the top of the tree, **Showing**, names the scenario the pages show.

To find an entity, a carrier, a component type or a location, type part of its name in **Find an entity, carrier or location**.
The results are grouped by kind.
Press Esc to clear the box.

## Level pages

The main area shows one level page at a time.
A level is one branch of the record tree, from all the entities in the model down to one entity.

| Level            | Shows                                                         |
| ---------------- | ------------------------------------------------------------- |
| All entities     | Every entity in the model. The **Build** tab opens on it.     |
| All locations    | Every location, with its buses.                               |
| A location       | The buses and entities at one location.                       |
| A bus            | The entities connected to one bus.                            |
| A component type | Every entity of one component type, such as every generator.  |
| A carrier        | Every entity of one component type with one carrier.          |
| An entity        | The attributes of one entity.                                 |

The head of each level page has these parts, from top to bottom.

- The breadcrumb, which leads back up the tree.
  Select a part of it to open that level.
- The title, and the number of entities or locations at the level.
- **Inputs from**, which names the scenario shown.
- **Investment period**, if the model has more than one.
  Select a period to show only the entities active in it: an entity is active from its build year until its build year plus its lifetime.
- The **Time window** button.

Below the head, the page has the figures, the table and the map side by side, and the chart drawer at the bottom.
To resize the table and the map, drag the line between them, or the handle below them.
Double-click a line to reset it.

### Time window

The time window sets which hours of the time series the page uses.
It applies to the figures, the table and the charts.

| Option                       | Hours used                                                         |
| ---------------------------- | ------------------------------------------------------------------ |
| **Full span**                | Every hour of the investment period. This is the default.          |
| **Meteorological season**    | The hours of **Winter**, **Spring**, **Summer** or **Autumn**.     |
| **Custom range**             | The hours from **From** to **To**, once you select **Apply**.      |

A custom range must be at least 2 hours long, and inside the period.
When a window is set, Manta scales any figure summed over hours to a full year.
To go back to the full span, select **×** beside the button.

## Figures

The figures are tiles above the table, with one number each, such as **Generation capacity** or **Peak load**.
Each level has its own set.
A figure with **›** after its label, and a dotted line under its value, opens the level it summarises.

Some figures need the results of a run, such as **Curtailment** or **Market value**.
On the **Build** tab they show "—" and **Available in Inspect**.

## Table

The table lists the entities, locations or attributes of the level, one per row.
Its columns depend on the level.
On a component type or carrier page, it has one column for each attribute of that component type.

<!-- screenshot: user-guide/pages/build-table.png | The table of a component type page, with the column menu open -->

### Table bar

The bar above the table has these controls.

| Control                    | What it does                                                                                     |
| -------------------------- | ------------------------------------------------------------------------------------------------ |
| Row count                  | Shows how many rows pass the filters, out of how many in total.                                  |
| Filter chips               | Show each filter in use. Select **×** on a chip to remove that filter.                           |
| **Full screen**            | Shows the table on its own, over the whole page. Press Esc to go back.                           |
| **Columns**                | Shows or hides columns. **Show all** shows every column again.                                   |
| **Map & graph**            | Shows or hides the map and graph beside the table.                                               |

### Columns

To sort by a column, select its header.
Select it again to reverse the order.

The funnel in each header opens the column menu.
The menu sorts the column, and filters it by text, by a minimum and a maximum, or by a list of values.
It also shows statistics of the column, such as the mean, the median and the number of missing values, with a chart of how its values are spread.

Columns of time series have **Chart all**, which adds every series in the column to the [chart drawer](#chart-drawer).

### Cells

Point at a cell to show its controls.

| Control                           | What it does                                       |
| --------------------------------- | -------------------------------------------------- |
| **Open**                          | Opens the page of the entity, location or bus.     |
| **Show on the map**               | Zooms the map to the entity or location.           |
| **Show the route on the map**     | Zooms the map to a line or link.                   |
| **Copy the id**                   | Copies the identifier of the entity.               |
| **Add to the chart**              | Adds the time series in the cell to the chart drawer. |

On an entity page, the table lists the attributes of the entity, with **Attribute**, **Value**, **Unit** and **Source** columns.
A value in italics is the default, because the entity does not set it.
To find an attribute, type part of its name in **Filter attributes**.

In a draft scenario, a cell that the draft changes is marked.
Its tooltip states the value in the scenario the draft starts from.

## Map

The map shows the locations, buses and lines of the level, and the entities that have a location of their own.
A dashed line joins such an entity to its bus.
The line above the map states how many buses, lines and entities it shows.

<!-- screenshot: user-guide/pages/build-map.png | The map with region shading by generator capacity and the layers popover open -->

To open the page of a location, select its point or region.
To open the page of a line or of an entity, select it.
To add a location to a selection, or remove it, hold Ctrl (⌘ on a Mac) and select it.
The selection filters the table.

### Map layers

To change what the map draws, select **Map layers**.

| Layer               | Options                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------ |
| **Topology**        | Shows the buses and lines. On by default.                                                                    |
| **Entity siting**   | Shows the entities that have their own location. On by default.                                              |
| **Region shading**  | Colours each region by generator capacity, peak load, annual demand or storage volume, or off.               |
| **Line colouring**  | Colours each line by its capacity, or off.                                                                   |

Some options need the results of a run, such as utilisation, mean price and line loading.
On the **Build** tab they are unavailable, with the tooltip **Needs results: switch to Inspect**.

### Map controls and tools

| Control                   | What it does                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------ |
| **Zoom in**, **Zoom out** | Zooms the map.                                                                       |
| Frame button              | Zooms to the level, or out to the whole area.                                        |
| **Rotate north**          | Turns the map so north is up.                                                        |
| **Select locations**      | Selects the locations inside a box you drag. Hold Shift to add to the selection.     |
| Basemap                   | Sets the background: **Dark**, **Light** or **Satellite**.                           |
| Measure                   | Measures a **Distance** or an **Area** on the map.                                   |

To measure, select the map to add points, and double-click to finish.
Press Esc to clear the measurement, and Esc again to close the tool.

After you zoom to an entity, a chip at the top of the map names it.
Select **×** on the chip to go back to the view of the level.

## Graph

The graph draws buses and lines as a diagram, without geography.
To switch to it, select **Graph** above the map.

- On **All locations**, the graph shows the network of every bus.
- On a location, a bus or an entity, it shows the buses of that location, with the entities connected to each one.

On other levels, **Graph** is unavailable.
Select a bus or a line to open its page.
Select a group of entities in the diagram to filter the table to that group.

## Chart drawer

The chart drawer is at the bottom of the level page.
It has two views, **Statistics** and **Attributes**.

<!-- screenshot: user-guide/pages/build-chart-drawer.png | The chart drawer showing the Capacity by carrier statistic -->

**Statistics** shows standard charts of the level, such as **Capacity by carrier** or **Load duration curve**.
The charts are grouped as **Inputs** and **Run results**.
On the **Build** tab the run results are unavailable, with **Available in Inspect**.
On an entity page, statistics are unavailable, because a statistic needs a group of entities.

**Attributes** charts one attribute of the entities in the table.
Pick the attribute, then pick how to combine the entities.

| Aggregation           | Chart                                                                     |
| --------------------- | ------------------------------------------------------------------------- |
| **Sum**               | The sum over the entities.                                                |
| **Mean**              | The mean over the entities, weighted by capacity where that applies.      |
| **All**               | One line for each entity.                                                 |
| **Each (largest N)**  | One line for each of the largest entities.                                |
| **Picked in the table** | One line for each series you added from the table.                      |

**Download CSV** saves the data of the chart as a CSV file.
**Show as table** shows the picked series as a table instead of a chart.
**Clear the picked series** removes the series you added from the table.

## Full screen

The table, the map and graph, and the chart drawer each have a **Full screen** button.
It shows that part on its own, over the whole page.
To go back, select **Exit full screen** or press Esc.

## Draft scenarios

A draft scenario is a scenario you make on the **Build** tab, as a set of changes to a saved scenario.
Manta keeps it in this browser only.
Nobody else sees it, and runs do not use it yet.

<!-- screenshot: user-guide/pages/build-draft-scenario.png | The Scenarios panel with a draft scenario and its changes listed -->

To make a draft scenario, select **+** (**New scenario**) in the **Scenarios** panel.
Give it a **Name**, and optionally a **Description**.
Two drafts cannot have the same name.

A draft is listed in the **Scenarios** panel with a **Draft** label.
Point at it to show its actions.

| Action                   | What it does                                                                |
| ------------------------ | --------------------------------------------------------------------------- |
| **Add a change**         | Opens the **Add a change** dialog.                                          |
| **Add an entity**        | Opens the **Add an entity** dialog.                                         |
| **Rename or describe**   | Changes the name or description of the draft.                               |
| **Delete the draft**     | Deletes the draft and its changes, once you confirm. This cannot be undone. |

**Copy change set**, in the edit dialog, copies the changes of the draft as JSON.

The two buttons on the right of the header do the same as **Add a change** and **Add an entity**, for the level that is open.

### Add a change dialog

A change sets a new value for one attribute.

| Field          | What it sets                                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------------------------------ |
| Scenario       | The draft to add the change to, or the name of a new draft.                                                        |
| **Applies to** | **This entity**, or **Matching entities**, narrowed by component type, carrier and location.                       |
| Attribute      | The attribute to change.                                                                                           |
| Change         | **Set** replaces the value, **Multiply** multiplies it by a factor, and **Add** adds an amount to it.              |

Each change is listed under its draft.
Point at it to **Edit the change** or **Remove the change**.

### Add an entity dialog

The **Add an entity** dialog adds a new entity to a draft.
Pick its **Type** and **Carrier**, and give it a **Name**.
Then pick where it connects: one bus for most types, or a **From (input)** and a **To (output)** bus for a link.
Pick each bus by its location first.
To set an attribute, select **Add a value**.
Any attribute you leave out takes the default of the data record.

A new entity does not show on the map, in the tree or on the level pages yet.

### Change drawer

The change drawer opens at the bottom of the page when you select a change in the **Scenarios** panel.
It lists each entity or bus the change touches, with its value before and after the change, and the ratio between them.
Before is the scenario the change starts from, and after is the scenario that makes the change.
Drag the top of the drawer to make it taller or shorter.

## Planned future work

The Manta team is considering these changes to the **Build** tab.
They are ideas rather than commitments, and they may change or be dropped.
To see the latest planning, check the [milestones on GitHub](https://github.com/manta-plan/manta/milestones).
The linked issues have the discussion.

- Save a draft scenario to the data record, so that you can run it and share it ([#267](https://github.com/manta-plan/manta/issues/267), [#363](https://github.com/manta-plan/manta/issues/363)).
- Show new entities from a draft on the map, in the tree and on the level pages.
- Add entities with more than one output, such as a combined heat and power plant.
- Compare scenarios side by side ([#104](https://github.com/manta-plan/manta/issues/104)).
- Tell countries apart in the record tree and on the map ([#546](https://github.com/manta-plan/manta/issues/546)).
- Group or fade individual assets on the map when you zoom out ([#442](https://github.com/manta-plan/manta/issues/442)).
- Fix how scenarios nest in the **Scenarios** panel, and selecting **Base** after you make a draft ([#406](https://github.com/manta-plan/manta/issues/406), [#407](https://github.com/manta-plan/manta/issues/407)).
- Fix selecting several locations on the map ([#395](https://github.com/manta-plan/manta/issues/395)).
