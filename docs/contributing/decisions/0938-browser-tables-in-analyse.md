<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 938: Answer charts from tables kept in the browser

| ADR        | 938 |
| ---------- | --- |
| Status     | Implemented, 17 December 2026, in [#938](https://github.com/manta-plan/manta/pull/938), [#940](https://github.com/manta-plan/manta/pull/940), and [#957](https://github.com/manta-plan/manta/pull/957) |
| Decided in | [PR #938](https://github.com/manta-plan/manta/pull/938) |

The analyse tab currently round trips every single chart and filter setting and reloads their data from the main session. Here we define a new concept called browser tables which retrieve aggregated tables into the browsers duckdb memory and then compute filter changes from there.

> [!NOTE]
> The rest of this ADR was drafted with AI assistance.

## Context

Every chart in Analyse used to send its own query to the datarecord session, and every change of a filter sent it again.
Most of these queries read `p`, the power of each port of each entity at each snapshot.
It is the largest table of a result, with 86 million rows on the open-tyndp example.
The session has one CPU and about 1 GB of memory, so it works through the charts of a tab one after another.

Most charts need far less than that.
A yearly total needs one number per port and year, and most charts over time need one series per carrier and sector, which is the carrier of a bus.
Both are small once the session has added them up, and they stay the same whatever a filter picks.

We keep no copy of `p`, neither in the session nor in the browser, because of its size.

## Decision

The session adds up the values of a result into eight tables, each computed when a chart first needs it.
The browser keeps these tables in its own DuckDB and answers the charts and their filters from them.
A ninth table lists the snapshots, with their time, period, and duration.

| Tab | From the browser's tables | Still from the session |
| --- | --- | --- |
| **Energy balance** | All energy totals, flows between locations, and both electricity shares. The weekly power balance, unless a country filter is set. | The energy flow diagram |
| **Economic impact** | Costs, cost per MWh, levelised cost, revenue, and capture price | Prices and the merit order |
| **Dispatch decisions** | Power balance, dispatch, load, capacity factors, curtailed energy and its share, storage levels, residual load, load shedding, and unserved energy, unless a bus or country filter is set. | The two utilisation maps, and the utilisation per connection and of captive links |
| **Auxiliary impacts** | Emissions per period and location, and cumulative emissions | CO2 prices, land use, and curtailment per carrier |
| **Investment decisions** | Nothing: its charts read capacities, which have no hourly values. | All charts |

Charts that users build themselves follow the same rules, because the source depends on the query and not on the chart.
A query runs in the session if it needs a place or an asset at each snapshot, the highest or lowest share among places, or an energy total under a time filter.

We considered these alternatives:

- One query per tab, with a `UNION ALL` branch per chart, reads `p` once only if the query names the shared sum itself.
  It ties the charts of a tab together, and a filter on one chart still needs a new pass.
- The same tables in the session save the passes too, but every filter change still costs a request, and the tables take memory that the session needs for its queries.
- A second table of energies for the current time filter would serve only charts that users build themselves, because no built-in energy total follows a time filter.
- Hourly series with one row per series and snapshot have 4 million rows on open-tyndp.
  Adding them up needs a join and a group for each value, and the power balance took about 2 s to follow a filter in the app.
- Hourly series per location would answer the place filters too, but they are many times larger than the series per carrier and sector.

## Design

```mermaid
sequenceDiagram
    participant C as Chart
    participant B as DuckDB in the browser
    participant S as Datarecord session
    C->>B: Asks for its table
    opt The table is not there yet
        B->>S: SQL of the table, over Quack
        S->>S: One pass over the hourly values
        S-->>B: Rows of the table
        B->>B: Stores the table
    end
    C->>B: Chart query with the filters
    B-->>C: Values to draw
```

### Tables

The SQL of every table is in `result-queries.ts`, under `BROWSER_TABLES` and `HOURLY`, and runs in the session.
The rules of the model, such as signs, the name for load shedding, and weights, therefore stay in one place, and the browser only filters and adds up.
`fillBrowserTable` sends this SQL to the session over Quack and stores the answer with `CREATE TABLE … AS`.

The table below shows the sizes on open-tyndp, and the CPU time of the session to compute each table.

| Table | Contents | Used by | Rows or series | Sent | In the browser | Session |
| --- | --- | --- | --- | --- | --- | --- |
| `energy` | Energy per port and period | **Energy balance** | 4,936 rows | 0.6 MB | 1.4 MB | 4 s |
| `costs` | Costs and energy per period, location, component, and carrier | **Economic impact** | 1,898 rows | 0.2 MB | 0.6 MB | 4 s |
| `sales` | Revenue, payment, and energy sold per period, location, and carrier | **Economic impact** | 325 rows | 0.03 MB | 0.3 MB | 4 s |
| `co2` | Emissions per period, location, and carrier | **Auxiliary impacts** | No rows, as the model has no CO2 factors | under 0.1 MB | under 0.1 MB | 3 s |
| `power` | Power per component, carrier, and sector | **Dispatch decisions**, **Energy balance** | 229 series | 16 MB | 36 MB | 6 s |
| `shares` | Output as a share of capacity | **Dispatch decisions** | 53 series | 7.4 MB | 21 MB | 4 s |
| `weather` | Available and curtailed power of weather-driven generators | **Dispatch decisions** | 21 series | 2.9 MB | 9 MB | 4 s |
| `shedding` | Load shed, demand, and firm capacity | **Dispatch decisions** | 13 series | 0.9 MB | 2.5 MB | 7 s |
| `storage` | Storage levels | **Dispatch decisions** | 13 series | 0.9 MB | 2.5 MB | 1 s |
| Snapshots | Time, period, and duration of each snapshot | **Dispatch decisions**, **Energy balance** | 17,472 rows | 0.6 MB | 1.6 MB | under 0.1 s |
| All | | | | 30 MB | 75 MB | 36 s |

On the smaller model of Croatia and Slovenia, all tables together are 6 MB to send and 13 MB in the browser.

The yearly tables `energy`, `costs`, `sales`, and `co2` have one row per group.
Costs, sales, and emissions multiply `p` by values that can vary over time, such as a marginal cost, a price, or an efficiency, so the session multiplies them per snapshot and adds up the products.
Costs and sales are two tables because one query for both needs more memory than the session has.
Emissions have a table of their own because they need only the power of the generators that emit.
Beside its net energy, a row of `energy` has the energy that the port delivered to its bus.
The electricity shares need it, because a storage that charges and discharges has a net energy near zero.

For the hourly tables, the session sends one row per series, with its labels and all its values as a list, because a row per value takes several times as many bytes.
The browser turns this answer into two tables (`hourly-tables.ts`): `steps` has one row per snapshot and one column per series, and `series` has the labels of each column.
Both come from one answer, so a label cannot end up on the wrong column.

A possible follow-up is to derive more of these series in the browser.
Demand, load shed, the output as a share of capacity, and the curtailed share all follow from the other series and a small table of capacities, and the firm capacity and the number of assets are constant within a period.
The `shedding` table would then go away, and with it one pass over `p`, about 7 s of the 21 s that **Dispatch decisions** waits for on open-tyndp.
`shares` would keep only the utilisation, which divides the power of each asset by its own capacity.
`weather` would keep the available and the curtailed power.
Load shed at a location without demand would then count too, which `shedding` leaves out.

### Caching

The browser keeps two things, and a solved result never changes, so neither needs an update.

- The tables are in the memory of the browser tab (`browser-tables.ts`).
  The key of a table is the project, the revision of the result, and the SQL of the table.
  The SQL contains the carriers that the project names for load shedding and as weather-driven, so a change of these settings loads only the tables that use them.
  Charts that ask for the same table at the same time share one load, and a failed load is tried again by the next chart.
  The browser keeps the tables of the three results that were read last and drops older ones, unless a chart still reads them.
  Three large results take about 225 MB.
  Reloading the page or signing out removes all tables.
- The answers of the charts are kept per result, query, filters, and carrier settings, as before this decision.
  The last 400 are also in the browser's storage (IndexedDB), so a chart that was open before draws after a reload without its table.

A possible follow-up is to store fewer of these answers.
Every filter change adds one answer per chart, so answers that the browser computes in milliseconds push out slow ones from the session, such as prices.
For charts that read the browser's tables, the storage could keep only the answers under the filter selections saved with the dashboard.
Those are the filters that a dashboard opens with, because a reload drops what a user picked while viewing it.

### From a table to a chart

`runQuery` in `record-result-source.ts` chooses the source of each query.

1. If the query has hourly series and names no place, the browser looks up the columns it needs in `series`, under the filters on carriers and sectors.
   It then adds up these columns in `steps`, under the filters on time and period.
2. If the query is a total over the year, the browser filters and adds up the rows of `energy`, `costs`, `sales`, or `co2`.
   These tables have locations, so the location and country filters work too.
3. Otherwise the query runs in the session.
   It sends a chart over time as one list of values per series, which makes prices at 148 locations 10 MB instead of 56 MB.

A chart with stacked areas shows about 1,000 snapshots of a year.
DuckDB's `lttb` function picks them from the height of the whole stack, because all series of a stack need the same snapshots, and the query adds the highest and lowest ones.
A chart with lines shows about 2,000 snapshots, which `lttb` picks from the sum of all lines, each scaled by its range.
All lines keep the same snapshots, because a tooltip lists only the lines that have a value at the snapshot it points at.
The charting library can thin lines too, but it picks other snapshots for each line.
A comparison of two results, a chart that the session answers, and a chart with marks for load shedding or for its highest and lowest values show every snapshot.
A duration curve keeps its 100 highest and lowest values, both sides of a sudden drop, and every tenth value between them.
The data view and the averages use every snapshot.
An average of a percentage, such as a capacity factor, leaves out the snapshots in which a carrier has no capacity.
Before this decision they counted as 0 %, so a carrier first built in 2040 had a lower average when 2030 was shown too.

The chart editor lists the values of a column, such as the carriers, to choose from.
The periods are those that Analyse read when it opened the result.
For power and energies, the session reads these lists from its small tables of labels.
Other lists come from the browser's tables if it has them or is loading them, and from the session if not, because a list alone does not justify loading a table.

The SQL that Analyse shows for a chart stays the query that runs in the session, so a user can reproduce the numbers without the browser's tables.
The electricity shares follow the location and country filters, so a country's share is of the electricity generated there, without imports.
Which carriers count as storage is still read from the whole system.
This rule counts plants with a port on the CO2 bus as storage, which [#939](https://github.com/manta-plan/manta/issues/939) tracks.

## Consequences

The first chart of a tab waits for its tables, and after that the charts follow their filters without a request to the session.
The table below compares the charts that moved to the browser, on open-tyndp and without a filter.

| Tab | Charts that moved | Before, at every filter change | First load, once per result | After, at every filter change |
| --- | --- | --- | --- | --- |
| **Energy balance** | 10 | 69 s | 10 s | 0.4 s |
| **Economic impact** | 10 | 42 to 53 s | 8 s | 0.1 s |
| **Dispatch decisions** | 15 | 73 s | 21 s | 0.9 s |
| **Auxiliary impacts** | 3 | 3.5 s | 3 s | under 0.1 s |

The times add up all charts of the tab that moved, except the two electricity shares, which the 69 s leave out.
The 69 s are 63 s for the energy totals and 6 s for the weekly power balance, which were measured separately.
The times before already include the faster queries of [#938](https://github.com/manta-plan/manta/pull/938), so they are not the times before this work.
The times before and for the first load are those of the session with one CPU.
On a busier machine, filling a table took up to four times as long.
They were measured with [energy-models/datarecord#228](https://github.com/energy-models/datarecord/pull/228), which is not released yet.
With datarecord 0.1.0a4, filling `costs` takes three to five times as long, and the other tables take about the same time.
The times after were measured in DuckDB-Wasm outside the app, so they leave out the drawing of the charts.
A table that another tab has loaded is not loaded again: **Energy balance** and **Dispatch decisions** share `power`.

Some changes still cost a pass in the session for each chart: a bus or country filter on **Dispatch decisions**, a country filter on the weekly power balance, and any filter on the charts that the first table lists as still from the session.

A dashboard can give each chart a result of its own.
If a page shows more than three results, a filter change can load their tables again.

Analyse now computes in two places.
A new chart query has to find its columns in one of the browser's tables, and a test has to compare both paths.

The browser's DuckDB runs one query at a time, so a chart that reads a table still waits while a slower query runs in the session.
