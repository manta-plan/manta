<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 601: Analyse dashboards are code constants, an ordered flow, and stored in the browser for now

| ADR        | 601                                                                                    |
| ---------- | -------------------------------------------------------------------------------------- |
| Status     | Proposed                                                                               |
| Decided in | _To be filled in by the author: the issue, meeting or PR where this was decided._      |

> [!NOTE]
> This ADR was drafted with AI assistance.
> The author reviews it, and writes the intent, the rationale and the "Decided in" row in their own words.

## Context

_To be written by the author: why the Analyse tab needs dashboards, and what the decision-maker weighed._

The design below is the one the frontend built under #590.
Persistence in the backend is tracked in #451 and is not part of this ADR's implementation.

## Decision

_To be written by the author: the rationale for each choice, and who decided._

Summary of what is built:

- Built-in dashboards are constants in the frontend code, and any edit forks a user-owned copy.
- A layout is an ordered flow on a 12-column grid, with no free x/y position.
- Dashboards, frozen dashboards and My widgets are stored in the browser's `localStorage` for now.
- A run is referred to as `latest:<scenario>` or by run id, and is inherited from widget to tab to dashboard.
- A frozen dashboard stores run ids and names, not results.
- A filter widget's visitor state is page state and is not saved.

Alternatives are not recorded yet.
_To be written by the author: the options considered and why each was not chosen._

## Design

### Built-in dashboards and forks

Built-in dashboards are constants in the code, so they ship and change with a release and need no migration.
They are read-only: any edit to one, including a widget setting, creates a user copy that holds the edit, and the built-in stays as it was.

### Layout

A tab lays its widgets out as an ordered list on a 12-column grid.
Each widget has a width of 2 to 12 columns and a height that is either `fit` or a pixel value of at least 120, snapped to steps of 10.
A widget has no x or y: the order of the list and the widths decide where it lands, and a widget that does not fit the rest of a row starts the next one.

### Persistence

Dashboards, frozen dashboards and My widgets are saved in `localStorage` for now.
On first load the previous saved views are migrated into dashboards, and saved reports are dropped, as the new design has no report.
Backend persistence is deferred to #451 and will be a separate follow-up PR.
Until then a user's dashboards stay in one browser and are not shared.

### Run references

A widget, a tab or a dashboard names the run it shows as `latest:<scenario>`, which follows the newest run of that scenario, or as a run id, which pins one run.
A comparison run is set the same way, and `null` means no comparison.
A widget that sets no run uses its tab's, and a tab that sets none uses the dashboard's.
The run list behind the pickers reads each run's scenario, number and result revision from the run endpoints, added in #710 under #599.

### Frozen dashboards

Freezing a dashboard stores the run id and name of every reference, resolved from `latest:<scenario>` to a run id, and not the results.
Opening one reads those runs again.
Open question, tracked in #568: whether the backend keeps the revisions of old runs for as long as a frozen dashboard may refer to them.
If it does not, a frozen dashboard shows what remains and says which runs are gone.

### Filter widget state

What a visitor picks in a filter widget is page state.
It resets on reload and is not saved with the dashboard, so a dashboard opens the same way for everyone.
Follow-ups to the filter widget are in #600.

## Consequences

Built-in dashboards are easy to ship and change, at the cost of a fork once a user edits one, so users do not receive later changes to the built-in they copied.
The ordered flow keeps layouts valid at any width and makes saved layouts small, but a widget cannot be placed freely.
Storing in the browser needs no backend work now, but dashboards are lost with the browser's storage and cannot be shared until #451.
Frozen dashboards stay small, but depend on how long the backend keeps old revisions.

Revisit the storage choice when #451 is built, which changes the backend and the frontend's stores.
