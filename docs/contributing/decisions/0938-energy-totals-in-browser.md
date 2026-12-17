<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 938: Answer energy totals from a small table in the browser

| ADR        | 938 |
| ---------- | --- |
| Status     | Proposed, 17 December 2026 |
| Decided in | [PR #938](https://github.com/manta-plan/manta/pull/938) |

Currently having the analyse tab compute energy balance based totals costs about ~60s in total for each filter setting involving carrier, bus or country.
Instead we can build a per connection aggregate of the energy balances in about ~10s and transfer that to the browser where it is about half a MB large.
Any total can then be built in the frontend within a matter of ms from that.

> [!NOTE]
> The rest of this ADR was drafted with AI assistance.

## Context

An energy total is a sum over time, such as the energy balance per carrier or the net imports per location.
Every chart in Analyse sends its own query to the datarecord session, so each energy total reads the hourly power `p` of the result again.
On the open-tyndp example, `p` has 86 million rows, and the eight energy totals of the **Energy balance** tab took 63 s of CPU time together on a busy development machine.
One shared pass over `p` answered all eight in 11 s on the same machine.
Every change of a carrier, bus, or country filter repeats these reads.

All of these totals are sums of the same values.
The energy of each connection, which is one port of one entity, can be added up once per period.
That leaves 4,936 rows on open-tyndp, about 0.45 MB with their labels.

`p` is the largest table of a result, so we read it as a stream and store no copy of it, neither in the session nor in the browser.

## Decision

The browser keeps the energy per connection and period of a result in a table of its own DuckDB and answers every energy total over the whole year from it.
The session computes the rows of this table in one pass over `p`.

Everything that needs a value per snapshot stays in the session: time series, averages, extremes, power, and totals under a time filter.
So do costs, emissions, and curtailment, which combine `p` with other hourly values.

We considered these alternatives:

- One query per tab with a `UNION ALL` branch per chart reads `p` once only if the query names the shared sum itself.
  It ties the charts of a tab together, and a filter on one chart still needs a new pass.
- The same table in the session saves the passes too, but every filter change still costs a request, and the table takes memory that the session needs for its queries.
- A second table for the current time filter would serve only charts that users build themselves, because no built-in energy total follows a time filter.
  Replacing it while charts still wait for it needs more code than that gain is worth.
- A table per carrier, bus carrier, and snapshot in the browser would also answer time series, but it has 4 million rows on open-tyndp, at least 16 MB per result.
  The energy totals do not need it, so it is left to a decision of its own.

## Design

This section is the plan until the implementation is merged.

The session computes the table in this order:

1. It multiplies each value of `p` by the hours its snapshot stands for and adds these energies up per connection and period.
2. It adds the labels from `connection_site`: the entity, its type and carrier, and the location, country, and carrier of the bus.
3. It applies the sign and the name for load shedding, and adds the load shed at each bus.

Beside its net energy, a row has the energy that the port delivered to its bus.
The renewable share and the storage reliance need it, because a storage that charges and discharges has a net energy near zero.

These rules therefore stay in the SQL of the session, and the browser only filters and adds up.

The browser loads a table when a chart first asks for an energy total.
Charts that ask at the same time share one load.
A solved result does not change, so a table stays valid until the page is reloaded.
It depends on the revision and the project's carrier for load shedding.

The SQL that Analyse shows for a chart stays the query that runs in the session, so a user can reproduce the numbers without the browser's table.

The table answers the energy balance, supply, withdrawal, the flows between locations, and both electricity shares.
The shares follow the bus and country filters, so a country's share is of the electricity generated there, without imports.
Which carriers count as storage is still read from the whole system.

## Consequences

A filter on carriers, buses, countries, or periods changes an energy total without a request to the session.
The first energy total of a result waits for one pass over `p`, which took 3.5 s of CPU time on open-tyndp.
A total under a time filter still costs one pass per chart.
If the built-in energy totals are to follow the time filter, the table for the current time filter is worth another look.

Analyse now computes in two places.
A new energy total has to find its columns in the browser's table, and a test has to compare both paths.

The browser's DuckDB runs one query at a time, so an energy total still waits while a slower chart loads.
