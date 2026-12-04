<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Home page

The home page opens when you sign in.
It has two tabs on the left, **Projects** and **Data Catalogue**.

!!! info "Written for the Manta MVP"

    This page describes the MVP of the Manta web app.
    If your Manta is newer, some controls and screenshots may differ from what you see.

<!-- screenshot: user-guide/pages/home-overview.png | The home page on the Projects tab, with the sidebar, the header and two project cards -->

## Projects tab

The **Projects** tab shows the projects you own or work on.
A project is one energy system study, with one data record.
The [concepts page](../concepts.md) defines both terms.

<!-- screenshot: user-guide/pages/home-projects.png | The Projects tab with the actions menu open on one card -->

Each card shows the name of the project and the time it was last edited.
To open a project, select its card.
The project opens on its [Build tab](build.md).

Manta lists up to 100 projects.
The tab has no search, sorting or filter.

### Project actions

To see the actions for a project, hover over its card and select **…**.

| Action     | What it does                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------ |
| **Rename** | Opens the **Rename Project** drawer, where you change the name and the description of the project. |
| **Remove** | Not available during the beta.                                                                    |

The **Rename Project** drawer has two fields.
**Project Name** is required, so **Rename** stays unavailable while the field is empty.
**Description** is optional, and an empty description removes the old one.
To save, select **Rename** or press Enter in the name field.

### New projects

The **New Project** button is not available during the beta.
Its tooltip states the reason: each tester gets one project.

## Data Catalogue tab

The **Data Catalogue** tab lists the data records of all your projects in one table.
It is read-only.

<!-- screenshot: user-guide/pages/home-data-catalogue.png | The Data Catalogue tab with two data records -->

| Column          | Contents                                                                                                  |
| --------------- | --------------------------------------------------------------------------------------------------------- |
| **Name**        | The label of the data record. If its internal name differs from the label, the internal name is below it. |
| **Project**     | The project that has the data record.                                                                     |
| **Description** | The description of the data record, or "—" if it has none.                                                |

The table has no actions, search or sorting.
You cannot add a data record from this tab.

## Planned future work

The Manta team is considering these changes to the home page.
They are ideas rather than commitments, and they may change or be dropped.
To see the latest planning, check the [milestones on GitHub](https://github.com/manta-plan/manta/milestones).
The linked issues have the discussion.

- Create and remove projects yourself, once a new project can choose its own data.
- Look inside a data record from the **Data Catalogue** tab ([#421](https://github.com/manta-plan/manta/issues/421)).
- Show the list of projects sooner, from a cached copy, while Manta loads the latest one ([#560](https://github.com/manta-plan/manta/issues/560)).
