<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Workspace

The workspace is the page Manta opens when you select a project.
Its header, menus and footer are the same on every tab, and the sidebar and main area change with the tab.

!!! info "Written for the Manta MVP"

    This page describes the MVP of the Manta web app.
    If your Manta is newer, some controls and screenshots may differ from what you see.

<!-- screenshot: user-guide/pages/workspace-layout.png | The workspace on the Build tab, with the header, sidebar, main area and footer labelled -->

## Tabs

A project has four tabs: **Build**, **Run**, **Inspect** and **Analyse**.
They follow the order of a study, and each tab uses what the tab before it made:

1. **Build**: look through the model of your data record and sketch changes to it as scenarios.
2. **Run**: choose a playbook, set its settings and start a run, which writes its results.
3. **Inspect**: check the results of a run on the same views as Build.
4. **Analyse**: put the results of one or more runs into a report to share.

[How a project works in Manta](../how-a-project-works.md) describes these stages in more detail.

## Menus

| Menu     | Item                               | What it does                                                                            |
| -------- | ---------------------------------- | --------------------------------------------------------------------------------------- |
| **View** | **Zoom In**, **Zoom Out**          | Zooms the map. Shown only while the map is open.                                        |
| **View** | **Rotate North**                   | Turns the map so north is up. Shown only while the map is open.                         |
| **View** | **Light Theme** or **Dark Theme**  | Switches the theme.                                                                     |
| **View** | **Enter Fullscreen**               | Fills the screen with the browser window. Press F11 to do the same.                     |
| **Help** | **Welcome…**                       | Opens the welcome dialog of the project again.                                          |
| **Help** | **Keyboard Shortcuts**             | Lists the keyboard shortcuts.                                                           |
| **Help** | **Send Feedback…**                 | Opens the [Send Feedback dialog](support-header.md#send-feedback-dialog).                 |
| **Help** | **About**                          | Shows the name of the app. The version shown there is a placeholder.                    |

## Keyboard shortcuts

Shortcuts do not work while you are typing in a field.

| Key       | What it does                                  |
| --------- | --------------------------------------------- |
| 1         | Opens the **Build** tab.                      |
| 2         | Opens the **Run** tab.                        |
| 3         | Opens the **Inspect** tab.                    |
| 4         | Opens the **Analyse** tab.                    |
| ?         | Opens the list of keyboard shortcuts.         |
| + or =    | Zooms the map in, while the map is open.      |
| - or \_   | Zooms the map out, while the map is open.     |
| Esc       | Closes full screen and the measure tool.      |

## Planned future work

The Manta team is considering these changes to the workspace.
They are ideas rather than commitments, and they may change or be dropped.
To see the latest planning, check the [milestones on GitHub](https://github.com/manta-plan/manta/milestones).

- Share a project with other people from a **Share** button in the header.
