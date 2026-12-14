<!--
SPDX-FileCopyrightText: 2026 Manta contributors

SPDX-License-Identifier: MIT
-->

# OGSchema gaps found with four sample models

Four PyPSA models convert to an OGSchema record and back to a PyPSA network without loss
of inputs. Three of the rebuilt networks solve to the same objective as the original, and
we compared the fourth as built, without a solve. However, many PyPSA inputs have no
OGSchema field, and several required OGSchema fields have no PyPSA source. The schema also
lacks concepts that a planning model needs.

This page lists each gap, so that we can raise them with the maintainers of the schema.
It is not a full review of the schema. It covers what four models need.

The requests themselves are rows of the enhancement proposals table in our review document,
"OET OG Schemas review & feedback". A code such as B1 names a row of that table, which has
the full text of the request. This page says what the converter does about each gap today.

Since the four models ran, the converter has changed in three ways. A bus of another
energy carrier, such as hydrogen, is a record of its own, and so is each component on it.
Results have names outside `ext`. A device states its capacity in MW. We tested these
changes on PyPSA's example networks and on small networks, and we have not converted the
Zambia and Belgium models again.

## What was tested

"OGSchema" is our working name for OGS, the Open Grid Schemas, formerly
[SiennaSchemas](https://github.com/Sienna-Platform/SiennaSchemas). A record is a
datarecord, the parquet-based format that Manta stores a model in.

| | |
| --- | --- |
| Date | 18 November 2026 for the four models, and 14 December 2026 for the three changes |
| Schema that the converter writes | OGS 0.5.0, commit `a5ad7eb`, through the pydantic package `power-openapi-models` 0.5.0 |
| Carrier records | the open PR 104 at commit `8da532b`, copied into `playbook_library.ogschema.pr104` |
| Schema that the gaps were compared with | commit `97b925b` of 13 December 2026, which includes PR 139 |
| PyPSA | 1.4.0 for every conversion and solve |
| Converter | `playbook_library.ogschema`, branch `playbook/feat/ogschema-datarecord` |

The converter reads the schema from the pydantic package, so it writes the field names of
release 0.5.0. PR 139 removes solved state from the input schemas, and no package has it
yet. It renames `active_power` and `reactive_power` to `active_power_setpoint` and
`reactive_power_setpoint` on the generator, hydro and storage types and on `Source`. It
removes `active_power_flow` and `reactive_power_flow` from `Line`, `active_power` from
`InterconnectingConverter`, and `magnitude` and `angle` from `ACBus`. A record of this
converter therefore has the older names, and we did not validate a record against the newer
commit.

We compared the two commits on 14 December 2026. The converter writes 25 types of release
0.5.0, and the schema file of 17 of them changes between the commits. Their lists of
fields and of required fields differ only by the renames and removals above. We did not
compare the field descriptions, or the shared definitions in the `common.json` files.

### PyPSA v2

No PyPSA release has followed 1.4.0. We read the PyPSA repository on 9 December 2026 for
the changes on its `v2` branch, and the rows of the proposals table name each change that
affects a request. One change affects this converter directly: v2 deprecates `StorageUnit`,
and a `Store` gains an inflow and a spill cost to replace it (PyPSA PR 1934). The
converter writes a storage unit as a `StorageTechnology`, or as a `HydroTurbine` and a
`HydroReservoir` where it has an inflow. It has not read a network that states hydro as a
store with an inflow. Rows G4 and G6 follow from this change: the required fields of
`HydroReservoir` matter less for PyPSA, and an inflow and a spill cost on a storage
technology matter more.

The converter stays on PyPSA 1.4 for now, and will move to v2 once datarecord can build a
network with it. We loaded the full-resolution model of Croatia and Slovenia,
`HRV-SVN-full-res`, with the `v2` branch at commit `3cfa58cf`, without solving it. PyPSA v2
reads the network file with the same components and time series as PyPSA 1.4, and it
converts the model's 50 storage units to stores without errors. However, datarecord
0.1.0a3 cannot build the network under v2: its PyPSA tool imports `_CLASS_MAPPING` from
`pypsa.components.legacy` and reads `_unsuffixed_attrs`, and v2 removed both. With those
two lines patched, it builds the same network as under 1.4. Moving to v2 also means the
converter writes stores in place of storage units.

### The four models

We converted each model to a record, built a network from the record, and solved both.

| Model | Contains | Snapshots solved | Objective, original and rebuilt |
| --- | --- | --- | --- |
| `pypsa.examples.ac_dc_meshed()` | AC and DC buses, extendable generators, lines and links, a CO2 cap | all 10 | -3,474,256.04 |
| `pypsa.examples.model_energy()` | wind, solar, a battery, hydrogen storage, load shedding | all 2,920 | 8,078,135,675.45 |
| Zambia, from PyPSA-Earth | a fixed fleet, reservoir hydro, imports and exports, 64 buses | the year at 6-hourly steps | 395,806,282,830.15 |

The Zambia values agree to 15 significant figures, and the other two are identical. We did
not solve the Zambia model at hourly steps, which takes longer than five minutes.

On 14 December 2026 we converted and solved the two PyPSA examples again, with the
hydrogen store of model-energy as a carrier store. The objectives in the table did not
change, and each rebuilt network still has the objective of its original.

The fourth model is the full-resolution model of Belgium from PyPSA-Eur. It has 61 AC
buses, a hydrogen bus at each, 2,770 components, and 8,760 hourly snapshots in each of the
investment periods 2030, 2040 and 2050. We did not solve it. We compared the rebuilt network
with the original as built: the row count and index of each component class, each static
column, each time series over all 26,280 snapshots, the investment periods and all
weightings. Every item is equal, except for the rows of this table.

| Difference | Cells | Largest | Cause |
| --- | --- | --- | --- |
| carrier name on every component, and in the 552 land-use limits | all | names only | the converter derives each carrier name, so 19 carriers become 23 |
| line `type`, `r`, `x` and `b` | 79 lines | 22.9 ohm in `x` | the rebuilt line has the impedance that PyPSA computes from the line type, and no type |
| load `p_set` series | 137,715 | 1e-13 MW | the record stores a peak and a share of the peak |
| one CO2 limit | 1 | 8e-9 t | the record stores the limit for one year |
| colour and display name of the carrier `AC`; the unused carriers `DC` and `nuclear` | 2 | not numeric | the converter drops them |
| row order of generators, links and stores | none | none | order only: the cohorts of one technology come back together |
| bus column `onshore_bus` | none | none | empty in the original, so the record does not keep it |

The original stores an `x` for each line and also a line type, and PyPSA replaces the stored
value with the value from the type when it prepares a solve. For some lines the two differ:
one line stores 7.74 ohm and its type gives 21.85 ohm. After
`n.calculate_dependent_values()` on the original, the two networks agree to 7e-15.

This comparison and every Belgian and Zambian number on this page date from 18 November
2026. The converter then wrote each hydrogen bus with its store and links as one
`StorageTechnology`. It now writes them as carrier records (see
[Other energy carriers](#other-energy-carriers)), so the Belgian record would have other
types and other `ext` names for its 61 hydrogen buses. We have not measured them.

| | PyPSA record | OGSchema record |
| --- | --- | --- |
| convert a network to a record | 0.1 s | 0.9 s |
| write the record to disk | 3.6 s | 3.4 s |
| build a network from the record | 12.5 s | 10.9 s |
| size on disk | 43.5 MB | 30.1 MB |

The OGSchema record is about as fast as the PyPSA record, and it takes 31% less space on
disk. It is smaller because it stores each technology and its series once, not three
times. Each time is from one run on one laptop, so the times are rough.

## How a record stores a value with no field

OGS reserves a document-level `ext` map for source data that no field claims.
A record follows it with a naming rule.

| Name | Contains |
| --- | --- |
| `ext__pypsa__<attribute>` | a PyPSA input with no OGSchema field |
| `ext__pypsa__<role>__<attribute>` | the same, for one part of a merged component |
| `ts__ext__pypsa__<attribute>` | a PyPSA input series with no OGSchema field |
| `cohort__ext__pypsa__<attribute>` | a PyPSA input that differs by build year, over technology and build year |
| `ext__technology_group` | a technology label finer than prime mover and fuel |
| `ext__invented_candidate` | a mark on a technology that the converter invented |

The converter writes an `ext__pypsa__` value only where it differs from the PyPSA default.
So the `ext__` names of a record are the list of its gaps.

A result is not in `ext`. It has a name of its own, which [Results](#results) describes.

The converter reads its own `ext` names back, which is how a network returns as it went
in. OGS allows less today: a consumer must name each `ext` key in an ignore list, and it
skips a listed key. Row K5 asks for a rule that lets a consumer read a declared `ext` key
as data, so that a value with no field reaches a model until OGS adds the field.

## How PyPSA components merge into one type

Some PyPSA components have no OGSchema type of their own, but a group of them does. The
converter merges such a group into the type that has the same meaning. It keeps the PyPSA
names in `ext`, so that it can rebuild the group.

| PyPSA components | OGSchema | Roles in `ext` |
| --- | --- | --- |
| a store typed as a storage technology, the link that charges it, the link that discharges it, and their bus | one `StorageTechnology` | `bus`, `charge`, `discharge` |
| a load-shedding generator and the load on its bus | one `InterruptiblePowerLoad` | `shedding` |
| a storage unit with an inflow | a `HydroTurbine` and a `HydroReservoir` | none |

The type that the user gives the carrier of a store decides whether the converter merges
it. A store typed `EnergyReservoirStorage` makes its bus the inside of a storage
technology, which is how a battery with a bus of its own is written. A store typed
`CarrierStore` makes its bus a carrier bus, and the converter merges nothing (see
[Other energy carriers](#other-energy-carriers)). The model-energy and Belgium models
ran with their hydrogen stores typed the first way. The example carriers in
`playbook_library.ogschema.examples` now type them the second way.

A bus can hold several stores of a storage technology, one for each build year. The
converter writes one `StorageTechnology` for the bus, with the values of each build year
under that year.

A record that was not made from PyPSA has no stored names. For a storage technology named
`L`, the converter then builds a store `L`, a bus `L bus`, and the links `L charger` and
`L discharger`.

## Requests for OGS

### The identity of a technology

Two PyPSA carriers can have the same prime mover and fuel. In the PyPSA-Eur model of
Belgium, `solar` and `solar-hsat` are both `PVe`, and the three offshore wind carriers are
all `WS`. The model needs them apart, because each has its own land-use limit.

`prime_mover_type` follows the EIA 923 code list and describes the machine, so more codes
are the wrong fix. No component type has a field for a category or class. Row A1 asks for
a technology type record that each device and each technology links to, and issue 132
proposes it. An earlier version of this page suggested a supplemental attribute for a
named group, which A1 replaces. For now a record stores the label as
`ext__technology_group`. The tz-oss-interop converter meets the same problem and keeps the
PyPSA carrier in a side file.

A PyPSA carrier also has a colour and a display name, and neither has a field. Row A6 asks
for a `DisplayInfo` supplemental attribute that any record can carry, such as a technology
type or the `Carrier` of PR 104. The converter drops both values today.

### Nested membership of buses

A model groups its buses by country, and often by state or region inside a country. The
schema offers three groupings, and none fits.

| Type | Groups per bus | Why it does not fit |
| --- | --- | --- |
| `Area` | one | means a control area, which power flow studies need for themselves |
| `LoadZone` | one | means a zone for price analysis, and requires two peak powers |
| `TradingHub` | many | means a hub where market bids settle, and has no field for its kind |

Row C1 asks for membership levels that nest, as topology and not only through a
supplemental attribute. One of its levels is a location that groups the electric bus and
the carrier buses at one place, which needs the `CarrierBus` of B1. For now a record stores
the PyPSA `country` column as the bus property `ext__pypsa__country`, and the `location`
column of the Belgian model as `ext__pypsa__location`.

### Other energy carriers

OGS 0.5.0 has AC and DC buses only. Row B1 asks for a bus of another energy carrier, and
PR 104 adds it with the records around it. The converter now writes these records, so a
hydrogen bus is no longer only the inside of a storage technology.

| PyPSA component | Record | Defined in |
| --- | --- | --- |
| a bus whose carrier is not electric | `CarrierBus`, and a `Carrier` for its carrier | PR 104 |
| a load on that bus | `CarrierDemand` | PR 104 |
| a store of fixed capacity on that bus | `CarrierStore` | PR 104 |
| an extendable store on that bus | `CarrierStoreTechnology` | `playbook_library.ogschema.proposed` |
| a link of fixed capacity with a port on that bus | `Link` | PR 104 |
| an extendable link with a port on that bus | `ConversionTechnology` | `playbook_library.ogschema.proposed` |
| a generator of fixed capacity on that bus | `CarrierSupply` | PR 104 |
| an extendable generator on that bus | `CarrierSupplyTechnology` | `playbook_library.ogschema.proposed` |

Three of the eight records come from no schema. PR 104 has no investment types, which row
B5 asks for, so we wrote the smallest three that hold a PyPSA candidate. Each has the
fields of its PR 104 record, capacity limits that may differ by build year, a capital
cost, a lifetime, and financial data that is optional (rows E1 and E3). Their shape is our
proposal, and no maintainer has seen it.

A `Link` of PR 104 has one input bus and a list of output ports, each with a bus and an
efficiency. The converter writes PyPSA's `bus0` as the input, and `bus1` to `bus4` as the
ports 1 to 4. A datarecord has no lists, so port `k` is the pair of names
`output_ports__<k>__bus` and `output_ports__<k>__efficiency`. A fuel cell that also heats a
heat bus has this row:

| `bus` | `output_ports__1__bus` | `output_ports__1__efficiency` | `output_ports__2__bus` | `output_ports__2__efficiency` |
| --- | --- | --- | --- | --- |
| `hydrogen south` | `electricity` | 0.5 | `heat` | 0.3 |

The fuel cell draws hydrogen at its input, and for each MW it draws it gives 0.5 MW to the
electric bus and 0.3 MW to the heat bus. The PyPSA carrier of a link, such as
`H2 Electrolysis`, is a `Carrier` record as well, so the rebuilt link keeps the name of its
carrier.

The Belgian model has three hydrogen cohorts on each hydrogen bus, one for each investment
period. As one `StorageTechnology`, the electrolyser, the fuel cell and the store shared a
lifetime, and the cost and lifetime of the two links were in `ext` (row G1). Each is now a
technology of its own, with its own lifetime and its values by build year. We tested this
on a network of one bus and two periods, not on the Belgian model.

A generator on a carrier bus is a `CarrierSupply`, such as a hydrogen import. The user
gives its PyPSA carrier the type `CarrierSupply`, as for a `CarrierStore`. The record has
the two limits on its flow in MW, which are `p_nom` times `p_min_pu` and `p_nom` times
`p_max_pu`, and `marginal_cost` as its `variable_cost`. An extendable supply is a
`CarrierSupplyTechnology`, with capacity limits in MW, a lifetime and `p_min_pu` as its
minimum load fraction (row B5). None of the four models has a generator on a carrier bus.
We tested the two records on the model-energy example with two hydrogen imports added.

The records leave these gaps open:

- A port has no name and no direction (row B2). Port `k` of a record is PyPSA's
  `bus<k>` by position alone, and a record holds four output ports at most.
- A pipeline is a `Link` (row B6). PR 104 uses its `Link` for transport too, so a link
  between two hydrogen buses is a `Link` with one output port. A pipeline that flows both
  ways has a negative lower limit on its input, which PR 104 allows. B6 asks for a
  transport record with a capacity in each direction, a loss and a length.
- An extendable pipeline is a `ConversionTechnology` (row B5). Our three investment types
  do not tell conversion from transport.
- A carrier supply has no energy limit and no efficiency (row F2). `e_sum_min`,
  `e_sum_max` and `efficiency` of a generator on a carrier bus stay in `ext`.
- A storage unit on a carrier bus has no record, and the converter refuses it. A
  `CarrierStore` has an energy capacity, and no power capacity or efficiency, so `p_nom`
  and the two efficiencies of the unit would be `ext` values that only this converter
  reads. A `CarrierSupply` stores nothing. The same asset converts as a store with a link
  that charges it and a link that discharges it, and PyPSA v2 deprecates `StorageUnit`
  in any case (see [PyPSA v2](#pypsa-v2)). Row A7 asks for the record that would hold the
  three as one. No row asks for a power limit on `CarrierStore`.
- A carrier store has no cyclic flag (row G3). `e_cyclic` of a hydrogen store stays in
  `ext`.
- An electric port is not a power injection (rows B7 and K6). A consumer that meets an
  unknown type must fail today, so a power-flow tool cannot skip `CarrierBus`. K6 asks for
  a declared list of types to skip. A tool that skips `Link` also loses the load of an
  electrolyser at its AC bus, which B7 covers.

### Investment periods and vintages

The record holds each technology the way OGS holds a multi-year portfolio, with
the build year as a key inside one technology. The converter collapses the three cohorts
of a PyPSA candidate into one technology, and `build` makes one PyPSA component per period
from it. We chose this over one technology per cohort, so that only PyPSA sees cohorts.
A `cohort` dimension over technology and build year lists the years in which each
technology can be built.

| Attribute over `cohort` | Rows in the Belgian record |
| --- | --- |
| `cohort__ext__pypsa__capital_cost` | 1,101 |
| `cohort__ext__pypsa__marginal_cost` | 1,101 |
| `cohort__ext__pypsa__efficiency` | 366, for 122 CCGT and OCGT technologies |
| `cohort__ext__pypsa__charge__` and `discharge__` with `capital_cost` and `marginal_cost`; `charge__efficiency` | 183 each |

The last row dates from 18 November 2026, when a hydrogen store and its links were one
storage technology. An electrolyser and a fuel cell are technologies of their own today, so
their values by build year have the names of the first three rows.

The converter writes a value by build year only where the cohorts of a technology differ.
The schema fields of the technology hold the value of the first build year, so a reader
that ignores `ext` still gets a usable technology.

- A technology has no vintages (row E4). A CCGT built in 2030 keeps an efficiency of 0.58 in
  2040, while a CCGT built in 2040 has 0.59. One OGS technology cannot say this,
  so the heat rate holds the 2030 value and the later ones are in `ext`. The same holds for
  the cost of each build year.
- An investment period is not a component (row D2). A period has a discount weight and a length
  in years. The record has a `period` dimension, and both weights are in `ext`.
- `MinMaxByKey` does not say what its key is (row E4). `capacity_limits` accepts it, and the
  description calls the key a stringified float. The converter reads the key as the build
  year, and writes it only where the limits differ by build year. The Belgian limits do not
  differ, so its record has none.
- Results have no build year (row J3). A solved PyPSA network has a capacity and a
  dispatch for each cohort of a technology. The converter refuses to write results for a
  network with cohorts, because its result rows have no build year (see
  [Results](#results)).
- `CarbonCaps` does not say how many years its limit covers (row F3). The limit is "in the target
  year". PyPSA's limit is for all years of a period, ten in the Belgian model. The converter
  writes the PyPSA limit divided by the years of the period.
- `MaximumCapacityRequirements` does not say what it counts (row F4). A PyPSA land-use limit
  counts candidate capacity only, at one bus. The requirement has no region of its own, and
  its description does not say whether existing plant counts. The Belgian record attaches
  531 existing generators to candidate technologies, so a reader could count them. Each
  requirement is associated with one whole technology, so the reader must use `target_year`
  and the lifetime to find the cohorts that PyPSA counts.
- One weather year repeats in each period (row D5). The three periods all use the weather of
  2013, and the record has no mark of the repeat. Several weather years fit as scenarios
  (see [Scenarios](#scenarios)). What remains missing is a link from a period to its
  weather years.

### Investment data

- PyPSA's `capital_cost` has no field (rows E1 and E6). `CapitalCost` is an overnight
  cost in USD/MW, and `TechnologyFinancialData` turns it into an annuity. PyPSA's
  `capital_cost` is the cost of 1 MW over the modelled horizon, so it equals an annualised
  cost only when the snapshots cover one year. A PyPSA model often has only this value,
  which cannot be turned back into an overnight cost, so the converter keeps it as
  `ext__pypsa__capital_cost`. E1 asks OGS to hold the inputs that PyPSA computes it from:
  an overnight cost, a discount rate and a lifetime. E6 asks for a fixed operation and
  maintenance cost per MW and year, which PyPSA adds to the annuity as `fom_cost`. The
  `fixed` field of an operation cost does not hold it, because that is a cost per hour
  that a unit is online.
- `TechnologyFinancialData` requires nine fields (row E1). PyPSA has a source for one
  of them, `discount_rate`, and only where the model sets `overnight_cost`. E1 asks that
  only the discount rate and the lifetime are required beside an overnight cost.
- A `SupplyTechnology` has no efficiency of its own (row E8). PyPSA needs the efficiency
  of a candidate for its fuel use and its emissions. The converter writes the efficiency
  of a thermal candidate as the heat rate in `operation_costs`, and an efficiency that
  differs by build year as `cohort__ext__pypsa__efficiency`.
- A technology has no existing capacity (row E2). An extendable PyPSA asset has a
  `p_nom` that already exists. The schema expects a separate operations component, named
  through `ExistingDevices`.
- `NodalHVDCTransportTechnology` has no flow limits per direction and no impedance (row I1). A
  PyPSA link has `p_min_pu` and `p_max_pu`, and a line between DC buses has a resistance.
- A `StorageTechnology` has one lifetime and one set of financial data (row G1). Its
  charge, discharge and energy parts each have a capital cost, but they share the lifetime.
  An electrolyser and a cavern do not last equally long. The carrier records avoid this
  for a hydrogen store, which is why its links are technologies of their own now.
- `StorageTechnology` does not say where it counts discharge capacity (row G2). PyPSA
  sizes a link at its input. We store discharge capacity at the grid side, which is the
  PyPSA value times the efficiency.
- Operations types have no build year, lifetime or capacity bounds (row E3). A fixed PyPSA
  generator can have all of them. The capacity bounds go to `ext`.
- Build year and retirement year exist only on a technology. `RetirementPotential` has
  a build year and a planned retirement year for each existing generator, and it attaches
  to a `SupplyTechnology`. An existing fleet with no candidate of its kind has no technology.
  The converter then invents one for each kind of generator, with a capacity limit of 0 and
  the mark `ext__invented_candidate`. It builds no PyPSA component for an invented
  technology. The Zambia record has six.
- Retirement is a calendar year, and lifetime is a duration. The converter writes the
  build year plus the lifetime, rounded to whole years. A generator with no build year then
  gets a retirement year such as 25, which is not a calendar year. This is the case for the
  112 wind and solar generators of the Zambia model.
- `RetirementPotential` covers generators only (row E3). Storage units, links and lines keep
  their build year and lifetime in `ext`.

### Storage and hydro

- Cyclic storage has no field (row G3). PyPSA's `cyclic_state_of_charge` and `e_cyclic`
  require the final level to equal the first. `StorageTechnology`, `HydroReservoir` and the
  `CarrierStore` of PR 104 cannot state it.
- `HydroReservoir` requires fields that an energy model does not have (row G4). These
  are `outflow`, `intake_elevation` and `head_to_volume_factor`.
- A missing `losses` means that a store loses all its energy each hour (row G5).
  `losses` of a `StorageTechnology` defaults to 1.0 per hour, while PyPSA's `standing_loss`
  defaults to 0. The converter always writes `losses`, and it reads a missing value as 0,
  not as the schema default. The two loss fields also differ in their time base.
  `self_discharge` of `EnergyReservoirStorage` and of `CarrierStore` is per minute, so the
  converter divides the hourly `standing_loss` of a carrier store by 60.
- A storage technology has no inflow and no spill cost (row G6). The converter writes a
  storage unit with an inflow as a `HydroTurbine` and a `HydroReservoir`, which have both,
  and it refuses extendable hydro. PyPSA v2 puts the inflow and the spill cost on a
  `Store`, which PyPSA 1.4.0 does not have.
- A cycle limit is a whole number of cycles per year (row G7). `cycle_limits` of
  `EnergyReservoirStorage` is an integer with a default of 10000, and `StorageTechnology`
  has no cycle limit. PyPSA's `Store.cycles_max` counts equivalent full cycles over the
  whole horizon as a float (PyPSA PR 2006). PyPSA 1.4.0 does not have it, so no sample
  model sets it and the converter does not map it.
- `HydroDispatch` has no efficiency. A PyPSA run-of-river generator has one.
- A variable cost cannot change in time on a thermal unit (row H1). In a `FuelCurve` the fuel cost
  and the heat rate can be time series, and `vom_cost` cannot. The converter writes the whole
  marginal cost as the variable cost, so the cost series of 41 Belgian units go to
  `ts__ext__pypsa__marginal_cost`. The efficiency series of 34 units go to the heat rate.
- Run-of-river hydro fits two types. `HydroDispatch` is described as hydro without a
  reservoir. `RenewableDispatch` accepts the prime mover `HY` as well, because no type
  restricts its prime movers. We use `HydroDispatch`, and the tz-oss-interop converter reads
  `RenewableDispatch` with `HY` as run-of-river.

### Demand, imports and lines

- An interruptible load has no size limit of its own. A PyPSA load-shedding generator
  has a capacity, and it can produce more than the demand on its bus.
- `Source` requires weekly energy limits and has no rating (row F2). PyPSA has no weekly limit.
- An AC interconnector modelled as a link has no type (row I2). The converter writes it as a
  `TwoTerminalGenericHVDCLine`, which is a guess from the two AC buses.
- Standard line types have no field (row I3). The converter writes the resolved
  resistance, reactance and susceptance, and keeps the type name in `ext`. Length, parallel
  circuits and `s_max_pu` have no field either.
- `angle_limits` is required on a `Line` (row I4). PyPSA's `v_ang_max` is unbounded by
  default. The converter writes no angle limit for a line that has none, so the record
  lacks a required value. One symmetric limit would be enough, because PyPSA 1.4.0 ignores
  `v_ang_min` (PyPSA PR 1910).
- Most device types state no capacity in MW (row K1). `rating` is apparent power in
  MVA, and PyPSA sizes every component but a line in MW, with no power factor.
  `ThermalStandard`, the two hydro types and `InterconnectingConverter` also have
  `active_power_limits` in MW, so the converter writes the capacity there and reads it
  from there. `RenewableDispatch` has only `rating` and `power_factor`. The converter
  writes a power factor of 1, and reads the capacity as `rating` times `power_factor`. An
  earlier version read `rating` as MW for every type.

### Scenarios

A PyPSA network with scenarios is a two-stage stochastic model: capacities are shared, and
dispatch is optimised for each scenario. Each component and each time series then has a
scenario index, and `n.scenario_weightings` gives each scenario a weight. OGS has
the time series type `Scenarios` for this. It holds `scenario_count` series in one array,
and it is a forecast type, with `initial_timestamp`, `horizon`, `interval` and `count`.

The record keeps a series that differs between scenarios as the `ts__` attribute over
`entity`, `snapshot` and `scenario`, with one row set per scenario. As an OGS
series it is one `Scenarios` series per component and attribute: `scenario_count` is the
number of scenarios, in the order of the `scenario` dimension, with one window over all
snapshots (`horizon` the whole run, `interval` `PT0S`, `count` 1). A `Scenarios` model with
those values validates against the pydantic package. A series that is the same in every
scenario is stored once, with no scenario.

| PyPSA input | Record | Gap |
| --- | --- | --- |
| scenario names | labels of the `scenario` dimension | `Scenarios` has no names, only a count |
| scenario weights | `scenario__ext__pypsa__weighting_weight` | `Scenarios` has no probabilities or weights |
| a static value that differs between scenarios | refused, with the component and attribute named | a static field cannot vary by scenario |
| a series over all snapshots in each scenario | one window, `count` 1 | `Scenarios` is a forecast type, so a planning series is a single forecast window |

We tested two and three scenarios of the Zambia-like network, with equal and unequal
weights. The solar `p_max_pu` and the inflow of a reservoir differ between scenarios. The
rebuilt networks have the same scenarios, weights, components and series, and they solve to
the same objective as the originals. With investment periods the snapshots are not one
contiguous run, so one window over all of them is untested.

### Results

A result is no longer an `ext` name. Row J1 asks for a results document with four parts,
and a record that the converter writes with `results_only=True` now has a place for each.

| Part of the results document in J1 | In the record |
| --- | --- |
| a pointer to the input document | the results are a layer over the input record, which is the parent revision |
| a record of the run | `schema.meta["result"]["run"]`, with the model and its version, the objective and the objective constant |
| a value row | a row of the attribute `result__<quantity>`, over the component that owns the value |
| a time series row | a row of the same attribute, over the component and `snapshot` |

The quantity is the part of the name that says what a value is. The table lists the
quantity of each PyPSA output, with the unit that PyPSA states for it.

| PyPSA output | Quantity | Unit |
| --- | --- | --- |
| `p_nom_opt` | `optimal_capacity` | MW |
| `s_nom_opt` | `optimal_rating` | MVA |
| `e_nom_opt` | `optimal_storage_capacity` | MWh |
| `p`, `q` | `active_power`, `reactive_power` | MW, MVar |
| `p0`, `p1` and each further port; `q0`, `q1` | `active_power_port_<n>`, `reactive_power_port_<n>` | MW, MVar |
| `p_dispatch`, `p_store`, `spill` | `discharge`, `charge`, `spill` | MW |
| `e`, `state_of_charge` | `storage_level` | MWh |
| `status`, `start_up`, `shut_down` | the same names | none stated; each value is 0 or 1 |
| `v_mag_pu`, `v_ang` | `voltage_magnitude`, `voltage_angle` | per unit, radians |
| `marginal_price` | `marginal_price` | currency/MWh |
| `mu_<limit>`, such as `mu_upper` | `shadow_price_<limit>` | currency per MW, MVA or MWh, by owner |
| `mu` of a global constraint | `shadow_price` | currency per unit of the limit |

Three capacity quantities replace PyPSA's one name pattern, so that each attribute has
one unit. A result of one part of a merged component has the role in its name, such as
`result__shedding__active_power`, and a result of a bus has the prefix of its dim, as in
`bus__result__marginal_price`. Each name is declared in the schema of the record. No name
contains `ext`, so a reader that raises an error for an `ext` name it does not list
accepts a results layer.

The quantity names are ours. OGS has no list of result quantities, and J1 leaves open
which frameworks the list should cover. These parts of J1 are missing from a record:

- The run has no solver, no solver status and no currency (row D4). A PyPSA network has no
  attribute for any of them.
- A value row has no period. The converter refuses the results of a network with cohorts
  (row J3).
- A shadow price does not name the field whose limit it prices. It keeps PyPSA's name of
  the limit.

The converter no longer writes the outputs that PyPSA derives from inputs alone, such as
an impedance per unit, because they are not results of a solve. A record written before
this change holds its results under `ext__pypsa_result__` names. The converter no longer
reads those names, so it builds the inputs of such a record alone. We have not tested this
on an older record.

### Other concepts

- A CO2 cap exists only for a portfolio (row F1). `CarbonCaps` belongs to
  `PortfolioDocument`, its unit is million tonnes, and it applies to the entities
  associated with it. A `SystemDocument` has no policy type.
- Other system-wide limits have no type (row F1). The Zambia model limits the total volume
  of transmission expansion. The converter keeps that constraint in the record's metadata.
- One model spans two documents (row D1). Loads and the operations devices exist only
  in `SystemDocument`. Technologies and requirements exist only in `PortfolioDocument`. A
  capacity expansion model with a load needs both.
- A carrier of a generator or a storage is not a component. The converter derives its
  PyPSA name from the component type, the prime mover, the fuel, the storage technology
  and the technology label. The `Carrier` of PR 104 holds the carrier of a carrier bus and
  of a link, which keep their PyPSA names. For the colour and the display name of a
  carrier, see [The identity of a technology](#the-identity-of-a-technology).
- Snapshot weightings have no field (row D3). A time series has a resolution, which
  covers uniform steps only.
- The storage technology codes are not the EIA codes. The schema says that `StorageTech`
  follows EIA form 923. The EIA-860 instructions list `ECC`, `FLB`, `PBB`, `LIB`, `MAB`,
  `NIB`, `NAB` and `OTH`. Only `LIB` is also in the schema, and `HGS`, `PTES` and `FLWB`
  appear in neither EIA form.
- The fuel list has no hydrogen and no general oil. EIA-860 has the code `H2`. A model
  with a carrier named `oil` must choose distillate or residual fuel oil. Coal has a general
  category, `COAL`, which is the schema's own addition.
- `GeographicInfo` has no kind (row C2). Each Belgian bus has an onshore and an offshore
  shape. The kind goes to `ext__pypsa__type`. The two country shapes are attached to
  nothing, because a country has no type.
- A reference does not name its target (row K2). A field such as `bus` or `arc` is an
  integer with a description. Our converter needs a hand-written table of which field
  points at which type.
- The pydantic package has units only as text (row K3). The schema marks units with
  `x-unit`, and the generated models keep them in the field description alone.

## PyPSA inputs stored in `ext`

Each number is the count of rows that the converter writes for that model. The
model-energy column is from 14 December 2026, with its hydrogen store as a carrier store.
The electrolyser and the turbine are then technologies of their own, so their capital costs
count among the six, and the names of the hydrogen bus and its links are no `ext` names.

| PyPSA input | Stored under `ext__pypsa__` as | AC-DC meshed | model-energy | Zambia |
| --- | --- | --- | --- | --- |
| `capital_cost` | `capital_cost` | 17 | 6 | 230 |
| `p_nom` of extendable generators and links | `p_nom` | 10 | | |
| `s_nom` of extendable lines | `s_nom` | 7 | | |
| `p_min_pu` and `p_max_pu` of extendable links | `p_min_pu`, `p_max_pu` | 4 each | | |
| `r` of lines between DC buses | `r` | 3 | | |
| `country` of buses | `country` | 9 | | 63 |
| cyclic storage flags | `cyclic_state_of_charge`, `e_cyclic` | | 1 each | 8 |
| name and `p_nom` of a load-shedding generator | `shedding__name`, `shedding__p_nom` | | 1 each | 64 each |
| `sign` of a load-shedding generator | `shedding__sign` | | | 64 |
| snapshot weightings | `weighting_objective`, `_stores`, `_generators` | | 2,920 each | |
| line `type` | `standard_type` | | | 107 |
| line `length`, `s_max_pu`, `i_nom`, `dc`, `underwater_fraction` | the same names | | | 107 each |
| line `num_parallel` | `num_parallel` | | | 71 |
| line `geometry` and `country` | the same names | | | 107 each |
| `p_nom_max` and `p_nom_min` of fixed generators | the same names | | | 120 and 10 |
| generator `weight` and `control` | the same names | | | 115 and 131 |
| `efficiency` of run-of-river generators | `efficiency` | | | 3 |
| bus `lat`, `lon`, `tag_area`, `tag_substation` | the same names | | | 56 each |

The Belgian model has more `ext` names than the other three, so it has its own table. It
dates from 18 November 2026, when each hydrogen bus was one storage technology. The rows
with `charge__`, `discharge__` and `bus__` names come from that merge, and a record
written today would not have them for a hydrogen bus.

| PyPSA input of the Belgian model | Stored under `ext__pypsa__` as | Rows |
| --- | --- | --- |
| `capital_cost` of the first build year | `capital_cost` | 1,058 |
| `capital_cost` of the charge and discharge links | `charge__capital_cost`, `discharge__capital_cost` | 61 each |
| `build_year` of the one line built in 2024 | `build_year` | 1 |
| name, lifetime and marginal cost of the hydrogen links | `charge__<attribute>`, `discharge__<attribute>` | 61 each |
| name and columns of the hydrogen bus | `bus__name`; `bus__location`, `bus__country` and five more | 61 each |
| cyclic storage flags | `e_cyclic_per_period`, `cyclic_state_of_charge` | 61 each |
| period weightings | `weighting_objective`, `weighting_years` | 3 each |
| marginal cost series of thermal units | `ts__ext__pypsa__marginal_cost` | 1,077,480 |
| line `b`, `s_nom`, `s_max_pu`, `length`, `num_parallel`, `i_nom`, `standard_type`, `geometry` and three more | the same names | 79 each |
| `asset_status` and `technology_group` of components | the same names | 1,058 and 1,115 |
| `geometry` and `resource_class` of generators | the same names | 538 and 691 |
| `p_nom_min` of fixed generators | `p_nom_min` | 44 |
| bus `country`, `location`, `geometry`, `busmap_all`, `busmap_5` and six more | the same names | 61 each |
| kind of a shape | `type` | 65 |

The PyPSA column `technology_group` of this model contains the PyPSA carrier name. So
`ext__pypsa__technology_group` keeps the original carrier name next to the derived one,
such as `solar-hsat` next to `SupplyTechnology - PVe - hsat`. Our own label
`ext__technology_group` is on 84 components. The record has three invented technologies,
for oil, waste and biomass plant.

## Required fields with no source

The validation runs as DuckDB queries over the record. Every missing value is one of the
nine `financial_data` fields of an investment technology. PyPSA has no source for them.

| Model | Missing values | On |
| --- | --- | --- |
| AC-DC meshed | 153 | 17 technologies |
| model-energy | 27 | 2 `SupplyTechnology` and 1 `StorageTechnology`, the battery |
| Zambia | 54 | the 6 invented technologies; nothing in the model is extendable |
| Belgium | 4,590 | 309 `SupplyTechnology`, 122 `StorageTechnology` and 79 `NodalACTransportTechnology` |

The model-energy row is from 14 December 2026. Its hydrogen store, electrolyser and
turbine lack nothing, because the two investment types that we propose for them do not
require financial data (row E1). The Belgian row is from 18 November 2026, and 61 of its
122 storage technologies were hydrogen buses.

The validation does not yet report a required object whose own fields are all optional,
such as the `angle_limits` of a `Line`.

## Required fields filled with a constant

PyPSA has no value for these fields, so the converter writes a fixed one.

| Type | Constant |
| --- | --- |
| `ACBus`, `DCBus` | `number` is the position of the bus; `available` is true |
| `PowerLoad`, `InterruptiblePowerLoad` | `max_reactive_power` 0; `base_power` is the peak load |
| `ThermalStandard` | `status` ONLINE; `reactive_power` 0; `fixed` 0; `fuel_cost` 0 |
| `RenewableDispatch` | `power_factor` 1; `reactive_power` 0 |
| `HydroDispatch`, `HydroTurbine` | `reactive_power` 0; `fixed` 0 |
| `HydroReservoir` | `outflow` 0; `intake_elevation` 0; `head_to_volume_factor` linear with 0 and 1; minimum level 0 |
| `Source` | both weekly energy limits 1e6, the schema default |
| `StorageTechnology` | `fixed`, `start_up` and `shut_down` 0 |
| `CarrierBus` | `available` is true |
| `SupplyTechnology`, invented | both capacity limits 0; `available` is true |
| `RetirementPotential` | `eligible_generators` is empty; `retirement_cost` is a zero curve |
| `Line` | `active_power_flow` 0; `reactive_power_flow` 0 |
| `TModelHVDCLine` | `l` 0; `c` 0; `base_current` is `s_nom / v_nom` |
| `InterconnectingConverter` | `active_power` 0 |
| `TwoTerminalGenericHVDCLine` | `active_power_flow` 0; the four reactive power limits 0 |
| `EmissionsData` | `pollutant` CO2; `basis` FUEL_INPUT; `energy_unit` GJ; `mass_unit` METRIC_TON |

Every component has `power_units` NATURAL_UNITS and a `base_power` equal to its capacity.

PR 139 removes three of these constants: `active_power_flow` and `reactive_power_flow` of a
`Line`, and `active_power` of an `InterconnectingConverter`, are no fields at commit
`97b925b`. The `reactive_power` constants remain under the name `reactive_power_setpoint`,
and so does `active_power_flow` of a `TwoTerminalGenericHVDCLine` as
`active_power_setpoint`.

## Where the meaning differs

| PyPSA | OGSchema | Difference |
| --- | --- | --- |
| `marginal_cost`, one cost per MWh of electricity | fuel cost times heat rate, plus a variable cost | the converter writes the whole cost as the variable cost, with a fuel cost of 0 |
| `efficiency` of a thermal generator | heat rate in GJ/MWh | `3.6 / efficiency`, so the value is not bit-exact after a round trip |
| `p_set` series of a load, in MW | a peak and a profile relative to it | the converter stores `max_active_power` and `ts__max_active_power` |
| `p_set` of a generator, which fixes dispatch | `active_power`, an initial operating point | written, but read back from `ext` |
| load-shedding generator | cost of an `InterruptiblePowerLoad` | the value of lost load is `marginal_cost / sign`; the generator can exceed the local demand |
| `import` loads at neighbour buses | `InterruptiblePowerLoad` | the carrier is lost, so imports and demand look the same |
| `export` generators | `Source` | the cost goes on the import offer curve, because the generator injects power |
| a storage unit with `max_hours` | `StorageTechnology` with equal minimum and maximum duration | PyPSA has one `p_nom` for charge and discharge; only the discharge limits are written |
| a store typed as a storage technology, with two links | `StorageTechnology` with no duration limit | the bus can contain nothing else |
| a store on a carrier bus, with `standing_loss` per hour | `CarrierStore` with `self_discharge` per minute | divided by 60 |
| `bus1` to `bus4` of a link at a carrier bus | output ports 1 to 4 of a `Link` | a port is known by its position; the efficiency of a port that a link does not use returns as 1, PyPSA's default, where the original may hold no value |
| a link between two carrier buses with a negative `p_min_pu` | `Link` with a negative lower input limit | PR 104 allows a negative minimum, for flow in the reverse direction |
| `p_nom` of a fixed device, in MW | `rating` in MVA, and `active_power_limits` in MW where the type has them | `rating` is the capacity at a power factor of 1; the capacity is read from the limit in MW, or from `rating` times `power_factor` |
| a static `p_max_pu` other than 1 on a fixed device | the upper limit of `active_power_limits`, or of `input_active_power_limits` on a `Link` | the limit is the derated capacity, and `ext__pypsa__nameplate` keeps `p_nom` |
| `p_max_pu` series of a generator on a carrier bus | `ts__max_active_power` of a `CarrierSupply` | the series is a share of the capacity, where PR 104 describes a series of the limits in MW |
| a storage unit with inflow | `HydroTurbine` and `HydroReservoir` in energy units | the level is `p_nom * max_hours`, so `max_hours` is lost where `p_nom` is 0 |
| `build_year` of a fixed generator | an entry in `RetirementPotential.build_year` | PyPSA's default of 0 means no entry |
| `lifetime` of a fixed generator | an entry in `planned_retirement_year` | rounded to whole years; 5 of 123 Zambia lifetimes change, by 0.013 years at most |
| `lifetime` of an extendable generator | `SupplyTechnology.lifetime` | rounded to whole years |
| a fixed generator can never retire early | `eligible_generators` | left empty, because a listed generator may be retired by the model |
| `co2_emissions` per carrier, in t per MWh of fuel | `EmissionsData` per component, in t/GJ | entities of one derived carrier must have the same rate |
| CO2 cap over the whole network | `CarbonCaps` over the associated entities, with a target year | the association is written and not read; the target year is empty |
| `efficiency` of a link | loss curve | `line_loss` is a fraction of capacity; a converter's loss is a function of DC current |
| direction of a link | `bus` and `dc_bus` of a converter | the converter type has no direction, so `ext__pypsa__from_dc` keeps it |
| a line with a standard type | `r`, `x` and `b` of a `Line` | the rebuilt line has no type, and custom line types are dropped |
| `b` and `g` of a line, one total each | a value at each end | halved |
| `v_ang_min` and `v_ang_max`, in degrees, unbounded by default | `angle_limits`, in radians, required | no row for an unbounded limit |
| `x` and `y` of a bus | `GeographicInfo` as a GeoJSON point | the coordinate system is in the record's metadata only |
| CO2 limit of a period, for all its years | `CarbonCaps` with a `target_year` | the limit is divided by the years of the period |
| land-use limit on the candidates of one carrier at one bus | `MaximumCapacityRequirements` with a `target_year` | associated with the whole technology; `target_year` and the lifetime say which cohorts count |
| an existing generator next to candidates of its kind | `ExistingDevices` of the one technology of its kind at its bus | PyPSA does not count it towards the land-use limit of the candidates |
| candidates of one kind built in several periods | one technology with values by build year | the schema fields hold the first build year; later efficiencies and costs are in `ext` |
| a cohort's `p_max_pu` series | one series per technology, from the cohort built first | a later cohort gets it from its build year, and PyPSA's default before |
| `efficiency` series of a thermal generator | heat rate series | the static curve stays next to the series |

## What the converter refuses

The converter raises an error for anything it cannot place. It currently refuses:

- a battery with fixed capacity
- pumped hydro and extendable hydro
- a store on an electric bus, and a generator typed `CarrierSupply` on one
- a store typed as a storage technology whose bus is no storage chain: one store, one link
  in and one link out for each build year, and nothing else
- a storage unit on a carrier bus, and a generator on one that is not typed
  `CarrierSupply`
- transformers, shunt impedances and processes
- a link with more than four output ports, a link with a third port that touches no
  carrier bus, and a link between two DC buses
- a static value that differs between scenarios
- a shape that is a point
- a capacity limit on a store, or on no extendable asset
- a store or a link of a storage chain that is not extendable
- cohorts of one technology that differ in a text column, or that have a value for one
  build year and none for another
- a cohort series that does not match the series of the cohort built first
- capacity limits that differ by build year on a line, on a link between electric buses,
  or on the discharging link of a storage chain
- results of a solved network with cohorts

Spatial and time aggregation do not work on an OGSchema record yet, because that code reads
the PyPSA names of a record.

## What is not tested yet

- The European sample record has 232,871 components. It would test speed, not the schema.
- No sample has transformers, unit commitment or reserves. Scenarios are tested on a small
  network only, without investment periods.
- We did not solve the Belgian model, and we did not write results to a record with
  investment periods.
- We have not converted the Zambia and Belgium models since the hydrogen buses became
  carrier buses. A hydrogen demand, a pipeline, a link with three ports and two hydrogen
  imports are tested on the model-energy example with those components added, and hydrogen
  cohorts on a network of one bus and two investment periods. No test has a carrier
  supply that is built in several investment periods.
- No record is validated against commit `97b925b`, and none is read by a tool other than
  this converter.
- PyPSA v2 is not tested.
