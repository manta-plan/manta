# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Bus, entity and time aggregation of PyPSA networks built from a datarecord.

An aggregation names a property of a dim. `aggregate_network` merges buses, then assets,
then snapshots, and `expand_network` spreads the results of the merged buses and assets
back over every bus and asset.

Buses with the same value of a bus property and carrier merge into one, named
`<value> <carrier>`. A bus that merges with no other keeps its name, which must not be the
name of a merged bus.
Lines between the same merged buses merge and span the distance between those buses,
stretched as their members stretch over the distance between their own buses, and take the
impedances of their type. Land-use limits at buses that merge add up into one. The results
of each bus are those of the bus it merged into.

Assets with the same value of an entity property merge into one, but only those of one
component, at the same buses, of the same carrier and of the same resource class.
Candidate assets, by the entity property `asset_status`, merge only within one cohort of
build year and lifetime.
Existing assets merge with those first and last active in the same investment periods, as
PyPSA-Eur merges power plants, so that the existing capacity in each period stays as it
was, and those active in none are dropped. Capacities and dispatch are split back over the
assets by their largest possible capacity if extendable candidates, or their capacity if
not, or equally where one of them has no limit.

An asset without a value of the entity property is solved apart, at its merged bus. With
`ungrouped: drop`, which needs an entity property, a generator, load, storage unit or store
without a value is left out of the solve instead: it keeps its capacity and carries no
flow, so a dropped load takes its demand out of the solve. Links and lines without a value
are always kept.

A text or custom attribute of a merged bus, line or asset keeps its value only where all
its members agree, and is left unset otherwise. Lines merged between the same buses that
differ in their carrier or their line type raise an error, because PyPSA cannot solve
without them.

Snapshots merge by a time aggregation, as `pypsa_time_aggregation` does.
"""

import re
from collections.abc import Iterator
from dataclasses import dataclass, replace

import numpy as np
import pandas as pd
import pypsa
from datarecord import RecordLike, Revision
from pandas.api.types import is_object_dtype, is_string_dtype
from pypsa.clustering.spatial import (
    DEFAULT_BUS_STRATEGIES,
    DEFAULT_LINE_STRATEGIES,
    DEFAULT_ONE_PORT_STRATEGIES,
    align_strategies,
    normed_or_uniform,
)
from pypsa.descriptors import nominal_attrs
from pypsa.geo import haversine_pts
from pypsa.network.power_flow import apply_line_types

from playbook_library.pypsa_configs import Aggregation
from playbook_library.pypsa_load_shedding import P_SHED, bus_demand, load_buses, split_shed
from playbook_library.pypsa_time_aggregation import cluster_network

ONE_PORTS = ["Generator", "Load", "StorageUnit", "Store"]
"""The components whose assets without a value an entity aggregation may leave out."""

ENTITY_COMPONENTS = [*ONE_PORTS, "Link"]
"""The components whose assets an entity aggregation merges, beside lines."""

COHORT = ["build_year", "lifetime"]
"""The attributes that set an asset's cohort, which an entity aggregation keeps apart."""

STATUS = "asset_status"
"""The entity property that marks an asset as a candidate or as existing."""

CANDIDATE = "candidate"
"""The value of `STATUS` of an asset whose cohort an entity aggregation keeps apart."""

EXISTING = "existing"
"""The value of `STATUS` a merged asset takes if any of its members has it."""

RESOURCE_CLASS = "resource_class"
"""The attribute whose classes an entity aggregation keeps apart, where assets have one."""

NO_HORIZONS = pd.DataFrame(columns=["first", "last"], dtype=float)
"""No existing assets by their first and last active periods, as for lines, whose cohorts
stay apart."""

NO_ASSETS = NO_HORIZONS.index
"""The labels of `NO_HORIZONS`."""

ENTITY_STRATEGIES = {
    **{k: v for k, v in DEFAULT_ONE_PORT_STRATEGIES.items() if k not in COHORT},
    "ramp_limit_up": "max",
    "ramp_limit_down": "max",
    "committable": "any",
    "length": "capacity_weighted_average",
    "e_initial": "sum",
    "state_of_charge_initial": "sum",
}
"""How the attributes of merged assets combine: as PyPSA-Eur merges power plants."""

LINE_STRATEGIES = {k: v for k, v in DEFAULT_LINE_STRATEGIES.items() if k not in COHORT}
"""How the attributes of parallel lines combine: as PyPSA merges lines, keeping cohorts.

Between buses that do not move, their impedances combine in parallel and their cost is
weighted by `s_nom`, and a line type sets their impedances from their merged length."""

STRETCHED = ["length", "r", "x", "g", "b", "capital_cost"]
"""The line attributes PyPSA scales with the length of a line between merged buses."""

TYPED = ["r", "x", "b"]
"""The line attributes PyPSA derives from a line type."""

HELD = ["status", "start_up", "shut_down"]
"""The commitment results each member of a merged asset takes from it, as it takes duals."""

BRANCHES = ["Line", "Transformer"]
"""The components whose members within a merged bus are dropped and keep their capacity."""

SUPPORTED_COMPONENTS = [
    "Bus",
    "Line",
    "GlobalConstraint",
    "Carrier",
    *ENTITY_COMPONENTS,
    "Transformer",
    "Shape",
    "SubNetwork",
    "LineType",
    "TransformerType",
]
"""The components a bus aggregation knows what to do with.

It merges buses and lines, carries over carriers and the merged global constraints, and
merges the assets of `ENTITY_COMPONENTS`. It leaves out transformers, which
`SpatialMaps.from_network` allows only within merged buses, shapes, and the sub-networks
and line and transformer types PyPSA sets up again."""

REPRESENTATIVE = "representative"
"""The line attribute by which a bus aggregation has PyPSA merge lines as `SpatialMaps.lines`."""

LINE_FLOWS = ["p0", "p1"]
"""The branch results a solve always sets, even where every branch lies within a merged bus."""

SOLVED = {
    "Link": LINE_FLOWS,
    "Store": ["p", "e"],
    "StorageUnit": ["p", "p_dispatch", "p_store", "state_of_charge"],
}
"""The asset results a solve always sets, `p` where not named, even where every asset is
left out."""

LAND_USE = "tech_capacity_expansion_limit"
"""The type of a global constraint that, at a bus and for a carrier, is a land-use limit.

PyPSA bounds by it the capacity of the extendable assets of the carrier at the bus active
in its investment period, or in any where it has none. A bus aggregation refuses global
constraints at buses that are not land-use limits."""

LIMIT_KEYS = ["carrier_attribute", "sense", "investment_period"]
"""The attributes of a land-use limit by which PyPSA finds the assets it bounds."""

SWAPPED = {
    "p0": "p1",
    "p1": "p0",
    "q0": "q1",
    "q1": "q0",
    "mu_upper": "mu_lower",
    "mu_lower": "mu_upper",
}
"""The result of a merged line at a member that runs the other way."""


@dataclass(frozen=True)
class SpatialMaps:
    """How the buses, lines and assets of a network map to those they merge into."""

    buses: pd.Series
    """Each bus to the bus it merges into, named `<value> <carrier>` by a bus aggregation,
    or to itself if it merges with no other bus."""

    lines: pd.Series
    """Each line between buses that stay apart to its representative line.

    Without a bus aggregation, parallel lines merge by the entity aggregation.
    """

    flipped: pd.Series
    """Whether each line of `lines` runs against the line it merges into."""

    entities: pd.Series
    """Each asset of `ENTITY_COMPONENTS` to its representative asset, or itself."""

    transformers: pd.Series
    """Each transformer between buses that stay apart to itself."""

    horizons: pd.DataFrame
    """Each asset with a value of the entity property that is not a candidate, to the
    `first` and `last` investment periods it is active in, or NaN if none.

    They merge by those periods instead of their cohort and split results by capacity.
    """

    ungrouped: pd.Index
    """The one-port assets without a value of the entity property, if left out."""

    constraints: pd.Series
    """Each global constraint to the one it merges into, or itself.

    Land-use limits at buses that merge, alike but for their constant, merge into one.
    """

    @classmethod
    def from_network(
        cls, n: pypsa.Network, rev: Revision, aggregation: Aggregation
    ) -> "SpatialMaps":
        """Return how `aggregation` merges the buses, lines and assets of `n`, built from `rev`.

        Each bus maps to `<value> <carrier>`, its value of the bus property and its carrier,
        or to itself if no other bus has the same value and carrier.
        Raises `ValueError` if `rev` lacks a property `aggregation` names, or the entity
        property `asset_status` for an entity aggregation, or leaves the bus property unset
        for a bus of `n`, or finds a bus of `n` that merges with no other but holds the name
        of a merged bus, or leaves `asset_status` unset for an asset other than a load with a
        value of the entity property. A load without it counts as existing. Assets and lines
        without a value of the entity property stay apart, except one-ports, which map to
        nothing if
        `aggregation.ungrouped` drops them. Existing assets merge only with those first and
        last active in the same investment periods, and those active in none map to nothing.
        Lines keep their cohorts apart whatever their status. Raises `NotImplementedError`
        for a bus aggregation that leaves a transformer between buses that stay apart, which
        PyPSA would drop, for a bus aggregation of global constraints at buses that are not
        land-use limits, and for an entity aggregation that sets a value for a transformer it
        keeps.
        """
        base = rev.record
        entities = pd.Index(
            [name for c in n.components[ENTITY_COMPONENTS] for name in c.static.index]
        )
        buses = _identity(n.c.buses.static.index)
        lines = _identity(n.c.lines.static.index)
        flipped = pd.Series(False, index=lines.index)
        constraints = _identity(n.c.global_constraints.static.index)
        if aggregation.bus is not None:
            values = _property(base, "bus", aggregation.bus).reindex(buses.index)
            unset = values.index[values.isna()]
            if len(unset):
                raise ValueError(f"bus.{aggregation.bus} is not set for {unset.tolist()}")
            buses = _bus_names(values, n.c.buses.static["carrier"])
            lines, flipped = _line_map(n, buses)
            constraints = _constraint_map(n, buses)
        transformers = _apart(n.components["Transformer"], buses)
        if aggregation.bus is not None and not transformers.empty:
            names = transformers.index.tolist()
            raise NotImplementedError(
                f"Bus aggregation of transformers between merged buses: {names}"
            )
        groups = _identity(entities)
        horizons = NO_HORIZONS
        ungrouped = NO_ASSETS
        if aggregation.entity is not None:
            values = _property(base, "entity", aggregation.entity)
            status = _property(base, "entity", STATUS, ", which entity aggregation needs")
            if values.reindex(transformers.index).notna().any():
                raise NotImplementedError("Entity aggregation of transformers")
            valued = values.reindex(entities).dropna().index
            statuses = status.reindex(valued)
            unset = valued[statuses.isna()].difference(n.c.loads.static.index)
            if len(unset):
                raise ValueError(f"entity.{STATUS} is not set for {unset.tolist()}")
            existing = valued[statuses != CANDIDATE]
            active = pd.concat([_horizons(n, c) for c in n.components[ENTITY_COMPONENTS]])
            horizons = active[active.index.isin(existing)]
            if aggregation.ungrouped == "drop":
                one_ports = pd.Index(
                    [name for c in n.components[ONE_PORTS] for name in c.static.index]
                )
                ungrouped = one_ports.difference(valued)
            groups = _entity_map(n, values, buses, horizons)
            if aggregation.bus is None:
                lines = _grouped(n.components["Line"], values, buses)
        maps = cls(buses, lines, flipped, groups, transformers, horizons, ungrouped, constraints)
        return replace(maps, entities=groups.drop(maps.dropped))

    @property
    def dropped(self) -> pd.Index:
        """The assets left out: those of `ungrouped`, and existing assets active in no
        investment period."""
        return self.horizons.index[self.horizons["last"].isna()].union(self.ungrouped)


def _identity(index: pd.Index) -> pd.Series:
    return pd.Series(index, index=index)


def _representatives(keys: pd.DataFrame) -> pd.Series:
    """Map each row label of `keys` to the first label, in row order, with equal keys."""
    labels = keys.index.to_series()
    by = [keys[column] for column in keys.columns]
    return labels.groupby(by, sort=False, dropna=False).transform("first")


def _bus_names(values: pd.Series, carriers: pd.Series) -> pd.Series:
    """Map each bus of `values` to `<value> <carrier>`, the bus it merges into, or to its
    own name if it merges with no other bus.

    Raises `ValueError` naming each bus that merges with no other but holds the name of a
    merged bus.
    """
    names = values.astype(str) + " " + carriers.reindex(values.index)
    lone = names.map(names.value_counts()) == 1
    clashes = names.index[lone & names.index.isin(names[~lone])]
    if len(clashes):
        raise ValueError(f"Buses {clashes.tolist()} hold the name of a merged bus they are not in")
    return names.where(~lone, names.index)


def _property(base: RecordLike, dim: str, name: str, use: str = " to aggregate by") -> pd.Series:
    """Return `<dim>.<name>` of `base`, by label.

    Raises `ValueError` if `base` has no such property, saying what it is for by `use`.
    """
    frame = base.properties[dim].df()
    if name not in frame.columns:
        raise ValueError(f"The record has no {dim} property {name!r}{use}")
    return frame.set_index(dim)[name]


def _ports(c: pypsa.Components) -> list[str]:
    return [f"bus{port}" for port in c.ports]


def _mapped(static: pd.DataFrame, buses: pd.Series, ports: list[str]) -> pd.DataFrame:
    """Return `static` with each bus in `ports` replaced by the bus it merges into."""
    return static.assign(**{port: static[port].map(buses).fillna("") for port in ports})


def _line_map(n: pypsa.Network, buses: pd.Series) -> tuple[pd.Series, pd.Series]:
    """Return the representative and direction of each line of `n` whose buses stay apart.

    Lines merge where their buses map to the same pair and they share a cohort, as
    `aggregate_buses` has PyPSA merge them.
    """
    static = _mapped(n.c.lines.static, buses, ["bus0", "bus1"])
    ends = static[["bus0", "bus1"]]
    pairs = pd.DataFrame(np.sort(ends.to_numpy(), axis=1), index=ends.index)
    keys = pd.concat([pairs, static[COHORT]], axis=1)
    apart = keys[pairs[0] != pairs[1]]
    return _representatives(apart), (ends["bus0"] > ends["bus1"])[apart.index]


def _apart(c: pypsa.Components, buses: pd.Series) -> pd.Series:
    """Map each branch of `c` whose buses stay apart to itself."""
    static = _mapped(c.static, buses, ["bus0", "bus1"])
    return _identity(static.index[static["bus0"] != static["bus1"]])


def _horizons(n: pypsa.Network, c: pypsa.Components) -> pd.DataFrame:
    """Return the `first` and `last` investment periods of `n` each asset of `c` is active in,
    or NaN if none.

    Without investment periods, an active asset is active in period 0.
    """
    periods = n.investment_periods
    if periods.empty:
        active = c.get_active_assets().to_frame(0)
    else:
        active = pd.DataFrame({period: c.get_active_assets(period) for period in periods})
    years = (active * active.columns.to_numpy()).where(active)
    return pd.DataFrame({"first": years.min(axis=1), "last": years.max(axis=1)})


def _grouped(
    c: pypsa.Components,
    values: pd.Series,
    buses: pd.Series,
    horizons: pd.DataFrame = NO_HORIZONS,
) -> pd.Series:
    """Map each asset of `c` to the first with its value, buses, carrier, resource class and
    vintage.

    The vintage of an asset in `horizons` is its periods there, and of any other its cohort.
    An asset without a value maps to itself.
    """
    static = _mapped(c.static, buses, _ports(c))
    vintage = static[static.columns.intersection(COHORT)].astype(float)
    vintage.loc[static.index.isin(horizons.index)] = np.nan
    keys = static[[*_ports(c), *static.columns.intersection(["carrier", RESOURCE_CLASS])]]
    keys = keys.join(vintage)
    keys = keys.join(horizons.reindex(static.index)).assign(value=values.reindex(static.index))
    valued = keys.dropna(subset=["value"])
    return _representatives(valued).combine_first(_identity(static.index))


def _entity_map(
    n: pypsa.Network, values: pd.Series, buses: pd.Series, horizons: pd.DataFrame
) -> pd.Series:
    components = n.components[ENTITY_COMPONENTS]
    return pd.concat([_grouped(c, values, buses, horizons) for c in components])


def _renamed(name: str, bus: str, merged: str) -> str:
    """Return `name` with `bus`, where it stands apart from other words, replaced by `merged`."""
    return re.sub(rf"(?<!\S){re.escape(bus)}(?!\S)", lambda _: merged, name)


def _is_land_use(static: pd.DataFrame) -> pd.Series:
    """Return whether each global constraint of `static` is a land-use limit."""
    located = (static["bus"] != "") & (static["carrier_attribute"] != "")
    return located & (static["type"] == LAND_USE)


def _constraint_map(n: pypsa.Network, buses: pd.Series) -> pd.Series:
    """Map each global constraint of `n` at a bus to the first alike at the same merged bus.

    Alike means equal in every input but `constant`. The merged constraint is named as the
    first, with its bus replaced by the merged bus where the name holds it as a word, as
    PyPSA-Eur names the land-use limits `land_use <carrier> <bus> <period>` of a clustered
    network. Where that gives one name to constraints that do not merge, each keeps the
    name of its first. A constraint at no bus maps to itself. Raises `NotImplementedError`
    naming the constraints at buses that are not land-use limits, by type.
    """
    c = n.components["GlobalConstraint"]
    static = c.static[c.static["bus"] != ""]
    unknown = static.index[~_is_land_use(static)]
    if len(unknown):
        types = static.loc[unknown, "type"]
        kinds = {kind: names.tolist() for kind, names in unknown.groupby(types).items()}
        raise NotImplementedError(f"No rule merges global constraints at buses of types {kinds}")
    keys = _mapped(static, buses, ["bus"]).drop(columns=["constant", *output_attrs(c)])
    first = _representatives(keys)
    at = static.loc[first.to_numpy(), "bus"]
    names = [_renamed(name, bus, buses[bus]) for name, bus in zip(first, at, strict=True)]
    renamed = pd.Series(names, first.index)
    shared = renamed.groupby(renamed).transform(lambda s: first[s.index].nunique() > 1)
    renamed = renamed.where(~shared, first)
    return renamed.combine_first(_identity(c.static.index)).reindex(c.static.index)


def dropped_assets(n: pypsa.Network, rev: Revision, aggregation: Aggregation) -> pd.Index:
    """Return the assets of `n`, built from `rev`, that `aggregation` leaves out of the solve."""
    if aggregation.bus is None and aggregation.entity is None:
        return NO_ASSETS
    return SpatialMaps.from_network(n, rev, aggregation).dropped


def _total(values: pd.Series) -> float:
    """Return the sum of `values`, or NaN where none is set."""
    return values.sum(min_count=1)


def _agreed(values: pd.Series) -> object:
    """Return the value all of `values` hold, NaN counting as one, or NaN if they differ."""
    return values.iat[0] if values.nunique(dropna=False) == 1 else np.nan


def _status(values: pd.Series) -> object:
    """Return the value all of `values` hold, else `EXISTING` if any is set and not
    `CANDIDATE`, else NaN."""
    agreed = _agreed(values)
    if pd.notna(agreed):
        return agreed
    return EXISTING if (values.notna() & (values != CANDIDATE)).any() else np.nan


def _unknown(static: pd.DataFrame, custom: pd.Index) -> dict[str, object]:
    """Return the strategy `_agreed` for `custom`, the columns of `static` PyPSA does not
    know, and for each column of text, PyPSA's own included, but `_status` for `STATUS`.

    Each keeps the value all members agree on, or is unset where they differ, in place of
    PyPSA's rule, which raises where text differs. A merged asset with a member that is set
    and not a candidate is existing, so that a later entity aggregation finds its `STATUS` set.
    """
    text = [col for col in static if is_object_dtype(static[col]) or is_string_dtype(static[col])]
    strategies = dict.fromkeys(custom.union(text), _agreed)
    return strategies | ({STATUS: _status} if STATUS in strategies else {})


def _check_agreed(static: pd.DataFrame, groups: pd.Series, ctype: str, ports: list[str]) -> None:
    """Raise `ValueError` naming each group of `groups`, rows of `static` of `ctype`, whose
    members differ in their carrier or `ports`, or lines in their type.

    `_agreed` would leave those unset, and PyPSA cannot solve without them.
    """
    needed = ["carrier", *(["type"] if ctype == "Line" else []), *ports]
    members = static.loc[groups.index, static.columns.intersection(needed)]
    differs = members.groupby(groups).nunique(dropna=False) > 1
    named = {name: row.index[row].tolist() for name, row in differs[differs.any(axis=1)].iterrows()}
    if named:
        raise ValueError(f"The members of {ctype} {named} differ in these attributes")


def _apply_line_types(n: pypsa.Network) -> None:
    """Set the impedances of each line of `n` with a type by its type, length and parallels.

    PyPSA sets them again before it solves, but setting them here leaves the merged network
    consistent and keeps PyPSA from warning that its type overrides the merged impedances.
    """
    lines = n.c.lines.static
    lines.loc[lines["type"] != "", TYPED] = 0.0
    apply_line_types(n)


def _extendable_buses(n: pypsa.Network, carrier: str, period: float, dropped: pd.Index) -> pd.Index:
    """Return the buses of `n` with an extendable asset of `carrier` outside `dropped` active
    in `period`, or in any if NaN, as PyPSA finds the assets a land-use limit bounds."""
    active = None if np.isnan(period) else int(period)
    buses = []
    for c in n.components[list(nominal_attrs)]:
        if "carrier" not in c.static:
            continue
        carried = c.static.index[c.static["carrier"] == carrier]
        assets = c.extendables.difference(dropped).intersection(carried)
        assets = c.filter_by_active_assets(assets, active)
        buses.append(c.static.loc[assets, "bus0" if c.name in n.branch_components else "bus"])
    return pd.Index(pd.concat(buses).unique())


def _limits(
    n: pypsa.Network, static: pd.DataFrame, dropped: pd.Index
) -> Iterator[tuple[pd.DataFrame, pd.Index]]:
    """Yield the land-use limits of `static` of each carrier and period, with the buses of
    `n` with an extendable asset outside `dropped` they bound."""
    limits = static[_is_land_use(static)]
    for (carrier, _, period), group in limits.groupby(LIMIT_KEYS, dropna=False):
        yield group, _extendable_buses(n, carrier, period, dropped)


def _partial(
    n: pypsa.Network, static: pd.DataFrame, groups: pd.Series, maps: SpatialMaps
) -> pd.Index:
    """Return the upper or fixed land-use limits `groups` merges those of `static` into that
    leave out a member bus of `n` with an extendable asset they would bound and `maps` keeps.

    That bus has no limit, so its assets have none, and their merged asset neither. A lower
    limit stays, as no lower limit is a lower limit of zero.
    """
    buses = maps.buses
    partial = pd.Index([])
    for group, extendable in _limits(n, static[static["sense"] != ">="], maps.dropped):
        free = buses[extendable[~extendable.isin(group["bus"])]]
        partial = partial.union(groups[group.index[buses[group["bus"]].isin(free).to_numpy()]])
    return partial


def _unbound(n: pypsa.Network, dropped: pd.Index) -> pd.Index:
    """Return the land-use limits of `n` at a bus without an extendable asset outside
    `dropped` they bound, which PyPSA could not select."""
    unbound = pd.Index([])
    for group, extendable in _limits(n, n.c.global_constraints.static, dropped):
        unbound = unbound.union(group.index[~group["bus"].isin(extendable)])
    return unbound


def remove_unbound_limits(n: pypsa.Network) -> None:
    """Remove the land-use limits of `n` at a bus without an extendable asset they bound,
    which PyPSA could not select."""
    n.remove("GlobalConstraint", _unbound(n, NO_ASSETS))


def _loose(static: pd.DataFrame) -> pd.Index:
    """Return the land-use limits of `static` that another of their bus, carrier, sense and
    period is tighter than, which PyPSA applies alongside it."""
    limits = static[_is_land_use(static)]
    tightness = limits["constant"].where(limits["sense"] == ">=", -limits["constant"])
    keys = [limits[k] for k in ["bus", *LIMIT_KEYS]]
    return limits.index.difference(tightness.groupby(keys, dropna=False).idxmax())


def _merged_constraints(n: pypsa.Network, maps: SpatialMaps) -> pd.DataFrame:
    """Return the global constraints of `n` merged as `maps` says, each as the first it
    merges, at its merged bus, with the constants of its members summed.

    Before they merge, a land-use limit is dropped where `_unbound` or `_loose` says, as it
    bounds nothing more. After, one is dropped where `_partial` says, as no limit is no bound.
    """
    static = n.c.global_constraints.static
    static = static.drop(_unbound(n, maps.dropped).union(_loose(static)))
    groups = maps.constraints[static.index]
    strategies = {**dict.fromkeys(static.columns, "first"), "constant": _total}
    merged = static.groupby(groups, sort=False).agg(strategies)
    merged = merged.drop(_partial(n, static, groups, maps))
    return _mapped(merged, maps.buses, ["bus"]).rename_axis(static.index.name)


def _s_nom_max(lines: pd.DataFrame, groups: pd.Series) -> pd.Series:
    """Return the `s_nom_max` of each line that lines of `groups` merge into.

    That is their summed `s_nom` and the largest extension, `s_nom_max` over `s_nom`, of
    those extendable, as PyPSA-Eur extends lines after it merges them. A line that is not
    extendable has no extension, as PyPSA bounds it by its `s_nom`. Raises `ValueError`
    naming each merged line whose summed `s_nom_min` exceeds its `s_nom_max`.
    """
    merging = _merging(groups)
    members = lines.loc[merging.index]
    extension = (members["s_nom_max"] - members["s_nom"]).where(members["s_nom_extendable"], 0.0)
    limits = members["s_nom"].groupby(merging).sum() + extension.groupby(merging).max()
    above = members["s_nom_min"].groupby(merging).sum() > limits
    names = above.index[above].tolist()
    if names:
        raise ValueError(f"Lines merge with `s_nom_min` above `s_nom_max` into {names}")
    return limits


def _span(n: pypsa.Network, static: pd.DataFrame) -> pd.Series:
    """Return the distance between the buses of each line of `static`."""
    coords = n.c.buses.static[["x", "y"]]
    ends = [coords.loc[static[end]] for end in ["bus0", "bus1"]]
    return pd.Series(haversine_pts(*ends), static.index)


def _detours(n: pypsa.Network, groups: pd.Series) -> pd.Series:
    """Return how many times the distance between its buses each line that `groups` merges
    lines of `n` into runs.

    That is the `s_nom`-weighted mean of its members' length over the distance between
    their own buses. Members without a length or that distance are left out, and a line of
    only those runs that distance, as PyPSA sets it.
    """
    lines = n.c.lines.static.loc[groups.index]
    span = _span(n, lines)
    members = groups[(lines["length"] > 0) & (span > 0)]
    shares = lines.loc[members.index, "s_nom"].groupby(members).transform(normed_or_uniform)
    detours = (lines.loc[members.index, "length"] / span[members.index] * shares).groupby(members)
    return detours.sum().reindex(groups.unique(), fill_value=1.0)


def _grid(n: pypsa.Network) -> pypsa.Network:
    """Return a network of the buses, lines and carriers of `n`, at its snapshots and
    investment periods, with the time series of its lines that are inputs."""
    grid = pypsa.Network()
    grid.set_snapshots(n.snapshots)
    grid.snapshot_weightings = n.snapshot_weightings
    if not n.investment_periods.empty:
        grid.set_investment_periods(n.investment_periods)
        grid.investment_period_weightings = n.investment_period_weightings
    grid.c.buses.static = n.c.buses.static
    grid.c.lines.static = n.c.lines.static
    grid.c.carriers.static = n.c.carriers.static
    for attr in n.c.lines.dynamic.keys() - set(output_attrs(n.components["Line"])):
        grid.c.lines.dynamic[attr] = n.c.lines.dynamic[attr]
    return grid


def aggregate_buses(n: pypsa.Network, maps: SpatialMaps) -> pypsa.Network:
    """Return the buses and lines of `n` merged as `maps` says, by PyPSA's clustering, with
    the carriers and merged global constraints of `n` and none of its assets.

    Lines merge between each pair of merged buses, under their representative line, as
    PyPSA merges them: they add up their parallels and capacity, and lines of one type keep
    it and take their impedances from it. They run the distance between the merged buses
    times `_detours`, and their impedances and cost scale with it. Their `s_nom_max` is as
    `_s_nom_max` says. Lines within a merged bus are dropped. The limits PyPSA reads from
    `nom_min_...` and `nom_max_...` bus attributes add up, and global constraints merge as
    `_merged_constraints` says. Text attributes, PyPSA's own included, and any other
    attribute PyPSA does not know, keep the value all members agree on, or are unset where
    they differ, as `_unknown` says, which leaves PyPSA's own at their default. Raises
    `ValueError` naming the merged lines whose members differ in their carrier or type, as
    `_check_agreed` says. Time series of results of an earlier solve at buses and lines are
    left out, as are transformers and shapes. Raises `NotImplementedError` naming the
    components of `n` with assets outside `SUPPORTED_COMPONENTS`.
    """
    unsupported = [
        c.name for c in n.components if c.name not in SUPPORTED_COMPONENTS and not c.static.empty
    ]
    if unsupported:
        raise NotImplementedError(f"Bus aggregation supports no components {unsupported}")
    buses, lines = n.c.buses.static, n.c.lines.static
    known = n.components["Bus"].defaults.index.union(list(DEFAULT_BUS_STRATEGIES))
    columns = buses.columns.difference(known)
    limits = columns[columns.str.startswith(("nom_min_", "nom_max_"))]
    strategies = {**_unknown(buses, columns), **dict.fromkeys(limits, _total)}
    known_lines = n.components["Line"].defaults.index.union(list(DEFAULT_LINE_STRATEGIES))
    line_columns = lines.columns.difference(known_lines)
    firsts = dict.fromkeys([*COHORT, REPRESENTATIVE], "first")
    line_strategies = {**_unknown(lines, line_columns), **firsts}
    _check_agreed(lines, maps.lines, "Line", [])
    s_nom_max = _s_nom_max(lines, maps.lines)
    grid = _grid(n)
    grid.c.lines.static = lines.assign(**{REPRESENTATIVE: maps.lines})
    clustered = grid.cluster.spatial.get_clustering_from_busmap(
        maps.buses,
        bus_strategies=strategies,
        line_strategies=line_strategies,
        custom_line_groupers=[REPRESENTATIVE],
    ).n
    names = clustered.c.lines.static.pop(REPRESENTATIVE)
    clustered.c.lines.static.rename(index=names, inplace=True)
    for frame in clustered.c.lines.dynamic.values():
        frame.rename(columns=names, inplace=True)
    static = clustered.c.lines.static
    detours = _detours(n, maps.lines)
    static.loc[detours.index, STRETCHED] = static.loc[detours.index, STRETCHED].mul(detours, axis=0)
    static.loc[s_nom_max.index, "s_nom_max"] = s_nom_max
    _apply_line_types(clustered)
    clustered.c.global_constraints.static = _merged_constraints(n, maps)
    return clustered


def _split(sizes: pd.Series) -> pd.Series:
    """Return each size's share of the group, or equal shares where one has no limit."""
    if np.isinf(sizes).any():
        return pd.Series(1.0 / len(sizes), sizes.index)
    return normed_or_uniform(sizes)


def _sizes(static: pd.DataFrame, ctype: str, existing: pd.Index) -> pd.Series:
    """Return each asset's largest capacity if an extendable candidate, else its capacity.

    The capacity is the attribute `nominal_attrs` names, and the largest capacity its `_max`.
    """
    nominal = nominal_attrs.get(ctype)
    if nominal not in static:
        return pd.Series(1.0, static.index)
    open_ended = static[f"{nominal}_extendable"] & ~static.index.isin(existing)
    return static[f"{nominal}_max"].where(open_ended, static[nominal])


def _shares(
    static: pd.DataFrame, ctype: str, groups: pd.Series, existing: pd.Index = NO_ASSETS
) -> pd.Series:
    """Return each asset's share of its group in `_sizes`.

    The shares are equal where one asset of the group has no limit, or the component has
    no capacity. A branch's share is that of `s_nom`, as PyPSA weighs lines.
    """
    if ctype in BRANCHES:
        return static["s_nom"].groupby(groups).transform(normed_or_uniform)
    return _sizes(static, ctype, existing).groupby(groups).transform(_split)


def is_result(attr: str) -> bool:
    """Whether the output `attr` of a component's static data is a result of a solve."""
    return attr.endswith("_opt") or attr.startswith("mu")


def _is_held(attr: str) -> bool:
    return attr.startswith("mu") or attr in HELD


def output_attrs(c: pypsa.Components) -> pd.Index:
    """The attributes of `c` that PyPSA outputs."""
    return c.defaults.index[c.defaults.status.astype(str).str.startswith("Output")]


def _reciprocal_sum(values: pd.Series) -> float:
    return 1.0 / values.sum()


def _weighted(
    values: pd.Series | pd.DataFrame, strategy: object, weights: pd.Series
) -> tuple[pd.Series | pd.DataFrame, object]:
    """Return `values` and `strategy` so that aggregating groups gives the merged values.

    Impedances combine in parallel and admittances add up, as of lines between buses that
    do not move.
    """
    if strategy in ("capacity_weighted_average", "length_capacity_weighted_average"):
        return values * weights, "sum"
    if strategy == "voltage_weighted_average":
        return values, "sum"
    if strategy == "reciprocal_voltage_weighted_average":
        return 1.0 / values, _reciprocal_sum
    return values, strategy


def _consensus(grouped: pd.api.typing.DataFrameGroupBy, ctype: str, attr: str) -> pd.DataFrame:
    """Return the time series each group of `grouped` agrees on, at each snapshot.

    Raises `ValueError` naming the groups of `ctype` whose members' series of `attr` differ,
    as PyPSA refuses static values without a rule that do not agree.
    """
    differ = grouped.nunique(dropna=False).gt(1).any(axis=1)
    if differ.any():
        names = differ.index[differ].tolist()
        raise ValueError(f"In {ctype} {names}, the time series of {attr} do not agree")
    return grouped.first()


def _aggregated(
    n: pypsa.Network,
    c: pypsa.Components,
    static: pd.DataFrame,
    groups: pd.Series,
    existing: pd.Index,
) -> tuple[pd.DataFrame, dict[str, pd.DataFrame]]:
    """Return the attributes and time series of the assets `groups` merges, rows of
    `static`, of `c` in `n`, under their representatives.

    Each attribute combines as `LINE_STRATEGIES` or `ENTITY_STRATEGIES` says, and one
    without a rule, static or time-varying, must agree within each group. A merged asset
    gets a time series of an attribute only where one of its members has one. An average
    is weighted by the shares `_shares` gives, by which the results are split back: by
    capacity, as PyPSA weighs one-ports, for existing assets and those not extendable.
    Parallel lines keep their buses, so they combine exactly: their impedances in parallel,
    their cost by `s_nom`, and their length as the line of their parallels that a line type
    gives the impedances combined in parallel. Text attributes and those PyPSA does not
    know combine as `_unknown` says. Raises `ValueError` naming the merged assets whose
    members differ in their carrier or buses, or lines in their type.
    """
    outputs = output_attrs(c)
    held = [attr for attr, df in c.dynamic.items() if df.columns.isin(static.index).any()]
    series = [attr for attr in held if attr not in outputs]
    static = static.loc[groups.index]
    _check_agreed(static, groups, c.name, _ports(c))
    custom = static.columns.difference(c.defaults.index)
    if c.name == "Line":
        parallels = static["num_parallel"].groupby(groups).transform(normed_or_uniform)
        static["length"] = parallels / static["length"]
        strategies = {**LINE_STRATEGIES, "length": _reciprocal_sum, **_unknown(static, custom)}
    else:
        strategies = {**ENTITY_STRATEGIES, **_unknown(static, custom)}
    weights = _shares(static, c.name, groups, existing)
    columns = static.columns.difference(outputs, sort=False)
    static_strategies = align_strategies(dict(strategies), columns, c.name)
    for column, strategy in static_strategies.items():
        static[column], static_strategies[column] = _weighted(static[column], strategy, weights)
    merged = static.groupby(groups, sort=False).agg(static_strategies)
    dynamic = {}
    for attr in series:
        with_series = groups.loc[groups.index.intersection(c.dynamic[attr].columns)].unique()
        timed = groups[groups.isin(with_series)]
        if timed.empty:
            continue
        dense = n.get_switchable_as_dense(c.name, attr, inds=timed.index)
        if attr not in strategies:
            dynamic[attr] = _consensus(dense.T.groupby(timed, sort=False), c.name, attr).T
            continue
        dense, strategy = _weighted(dense, strategies[attr], weights[timed.index])
        grouped = dense.T.groupby(timed, sort=False)
        combined = grouped.agg(strategy) if isinstance(strategy, str) else grouped.apply(strategy)
        dynamic[attr] = combined.T
    return merged, dynamic


def _merging(groups: pd.Series) -> pd.Series:
    """Return the members of `groups` that merge with another."""
    return groups[groups.groupby(groups).transform("size") > 1]


def _merge(
    target: pypsa.Network,
    n: pypsa.Network,
    c: pypsa.Components,
    static: pd.DataFrame,
    groups: pd.Series,
    existing: pd.Index = NO_ASSETS,
) -> None:
    """Set the assets of `c` in `target` to `static`, rows of `c` in `n`, with those that
    `groups` maps to one merged under their representative.

    The others keep their time series. Those merged take theirs from `_aggregated`, and
    keep their merged static values.
    """
    merging = _merging(groups)
    alone = static.index[~static.index.isin(merging.index)]
    merged, dynamic = _aggregated(n, c, static, merging, existing)
    assets = pd.concat([static.loc[alone], merged])
    target.remove(c.name, target.components[c.name].static.index)
    target.add(c.name, assets.index, **assets)
    for attr, df in c.dynamic.items():
        frame = pd.concat([df.loc[:, df.columns.isin(alone)], dynamic.get(attr)], axis=1)
        if not frame.empty:
            names = frame.columns.astype(object).rename("name")
            target.components[c.name].dynamic[attr] = frame.set_axis(names, axis=1)


def _merge_cohorts(static: pd.DataFrame, groups: pd.Series) -> None:
    """Set the cohort of each asset of `static` to its group's.

    The group is built in the last build year of its members and retires with the first
    of them, so it is active in each investment period all of them are active in, and
    never retires if none of them does, as PyPSA-Eur merges power plants.
    """
    built = static["build_year"].groupby(groups).transform("max")
    retired = (static["build_year"] + static["lifetime"]).groupby(groups).transform("min")
    static["build_year"] = built
    static["lifetime"] = retired - built


def aggregate_entities(target: pypsa.Network, n: pypsa.Network, maps: SpatialMaps) -> None:
    """Set the assets of `ENTITY_COMPONENTS` in `target` to those of `n`, at the buses
    `maps.buses` maps theirs to, with those `maps.entities` maps to one merged under their
    representative.

    The assets `maps.dropped` names are left out. Attributes combine as PyPSA-Eur merges
    power plants, and averages are weighted by the shares the results are split back by.
    Text attributes and those PyPSA does not know combine as `_aggregated` says. Each
    merged asset is built in the last build year of its members and retires with the first
    of them, so a candidate keeps its cohort, and one that maps to itself alone is left as
    it is.
    """
    for c in n.components[ENTITY_COMPONENTS]:
        kept = c.static[~c.static.index.isin(maps.dropped)]
        static = _mapped(kept, maps.buses, _ports(c))
        groups = maps.entities.reindex(static.index)
        if "build_year" in static:
            _merge_cohorts(static, groups)
        _merge(target, n, c, static, groups, maps.horizons.index)


def aggregate_lines(target: pypsa.Network, n: pypsa.Network, line_map: pd.Series) -> None:
    """Set the lines of `target` to those of `n`, with the parallel lines `line_map` maps to
    one merged under their representative.

    A merged line combines its members exactly, as `_aggregated` says. Lines of one type
    keep it and take their impedances from it. Parallels and capacities add up, `s_nom_max`
    is as `_s_nom_max` says, and averages are weighted by `s_nom`. Each merged line keeps
    the build year and lifetime of its members.
    """
    lines = n.c.lines.static
    limits = _s_nom_max(lines, line_map)
    _merge(target, n, n.components["Line"], lines, line_map)
    target.c.lines.static.loc[limits.index, "s_nom_max"] = limits
    _apply_line_types(target)


def aggregate_network(n: pypsa.Network, rev: Revision, aggregation: Aggregation) -> pypsa.Network:
    """Return `n`, built from `rev`, merged by `aggregation`: buses, then assets, then time.

    Without a bus aggregation, parallel lines merge by the entity aggregation. After the
    assets merge, `remove_unbound_limits` drops the land-use limits left unbound. Without
    any aggregation, `n` is returned as it is.
    """
    clustered = n
    if aggregation.bus is not None or aggregation.entity is not None:
        maps = SpatialMaps.from_network(n, rev, aggregation)
        if aggregation.bus is not None:
            clustered = aggregate_buses(n, maps)
        else:
            clustered = n.copy()
            aggregate_lines(clustered, n, maps.lines)
        aggregate_entities(clustered, n, maps)
        remove_unbound_limits(clustered)
    if aggregation.snapshot is not None:
        clustered = cluster_network(clustered, rev, aggregation.snapshot)
    return clustered


def _at(frame: pd.DataFrame | pd.Series, groups: pd.Series) -> pd.DataFrame | pd.Series:
    """Return the value of each member of `groups` in `frame`, at its representative.

    Members whose representative `frame` lacks a column for are left out.
    """
    if isinstance(frame, pd.Series):
        return frame.loc[groups.to_numpy()].set_axis(groups.index)
    present = groups[groups.isin(frame.columns)]
    return frame[present.to_numpy()].set_axis(present.index, axis=1)


def _fractions(
    n: pypsa.Network, c: pypsa.Components, groups: pd.Series, shares: pd.Series
) -> pd.DataFrame:
    """Return each member's share of its group's flow at each snapshot.

    A generator takes its share in proportion to its share of `shares` times its
    `p_max_pu`. Any other asset, or where that is 0 across the group, takes its share.
    """
    flat = pd.DataFrame(
        np.tile(shares.to_numpy(), (len(n.snapshots), 1)), n.snapshots, shares.index
    )
    if c.name != "Generator":
        return flat
    weights = flat * n.get_switchable_as_dense("Generator", "p_max_pu", inds=groups.index)
    totals = weights.T.groupby(groups).transform("sum").T
    return (weights / totals).where(totals != 0, flat)


def _energy_shares(static: pd.DataFrame, groups: pd.Series, shares: pd.Series) -> pd.Series:
    """Return each storage unit's share of its group's energy capacity: its share of power
    capacity times its `max_hours`."""
    energy = shares * static.loc[shares.index, "max_hours"]
    return energy.groupby(groups).transform(normed_or_uniform)


def _expand_buses(n_c: pypsa.Network, n_t: pypsa.Network, maps: SpatialMaps) -> None:
    for attr, frame in n_c.c.buses.dynamic.items():
        if attr in output_attrs(n_c.components["Bus"]) and not frame.empty:
            n_t.c.buses.dynamic[attr] = _at(frame, maps.buses)
    if P_SHED in n_c.c.buses.dynamic:
        shed = n_c.c.buses.dynamic[P_SHED]
        loads = n_t.c.loads.static.index.difference(maps.dropped)
        demand = bus_demand(n_t, loads).clip(lower=0.0)
        n_t.c.buses.dynamic[P_SHED] = split_shed(shed, maps.buses, demand)[load_buses(n_t)]


def _expand_branches(
    n_c: pypsa.Network, n_t: pypsa.Network, ctype: str, branches: pd.Series, flipped: pd.Series
) -> None:
    source, target = n_c.components[ctype], n_t.components[ctype]
    shares = _shares(target.static.loc[branches.index], ctype, branches)
    target.static["s_nom_opt"] = target.static["s_nom"]
    for attr in source.static.columns.intersection(output_attrs(source)):
        if is_result(attr):
            target.static.loc[shares.index, attr] = _at(source.static[attr], branches) * shares
    for attr, frame in source.dynamic.items():
        if attr not in output_attrs(source) or (frame.empty and attr not in LINE_FLOWS):
            continue
        ahead = _at(frame, branches)
        behind = _at(source.dynamic[SWAPPED[attr]], branches).reindex(columns=ahead.columns)
        swapped = flipped.reindex(ahead.columns).to_numpy()
        held = pd.DataFrame(np.where(swapped, behind, ahead), ahead.index, ahead.columns)
        value = held if attr.startswith("mu") else held * shares[held.columns]
        target.dynamic[attr] = value.reindex(columns=target.static.index, fill_value=0.0)


def _expand_entities(n_c: pypsa.Network, n_t: pypsa.Network, maps: SpatialMaps) -> None:
    for target in n_t.components:
        if (
            target.name in {"Bus", "SubNetwork", "GlobalConstraint", *BRANCHES}
            or target.static.empty
            or output_attrs(target).empty
        ):
            continue
        source = n_c.components[target.name]
        index = target.static.index.drop(maps.dropped, errors="ignore")
        groups = maps.entities.reindex(index).combine_first(_identity(index))
        shares = _shares(target.static.loc[index], target.name, groups, maps.horizons.index)
        for attr in source.static.columns.intersection(output_attrs(source)):
            if is_result(attr):
                held = _at(source.static[attr], groups)
                target.static[attr] = held if _is_held(attr) else held * shares
        fractions = _fractions(n_t, target, groups, shares)
        stored = fractions
        if target.name == "StorageUnit":
            stored = _fractions(n_t, target, groups, _energy_shares(target.static, groups, shares))
        for attr, frame in source.dynamic.items():
            if attr in output_attrs(source) and not frame.empty:
                held = _at(frame, groups)
                if target.name == "Load":
                    own = n_t.get_switchable_as_dense("Load", f"{attr}_set", inds=held.columns)
                    target.dynamic[attr] = own
                else:
                    split = stored if attr == "state_of_charge" else fractions
                    target.dynamic[attr] = held if _is_held(attr) else held * split[held.columns]
        _expand_dropped(target, target.static.index.intersection(maps.dropped))


def _expand_constraints(n_c: pypsa.Network, n_t: pypsa.Network, maps: SpatialMaps) -> None:
    """Give each global constraint the duals of the one it merged into, or 0 where that was
    dropped."""
    source, target = n_c.c.global_constraints, n_t.c.global_constraints
    for attr in source.static.columns.intersection(output_attrs(source)):
        held = source.static[attr].reindex(maps.constraints.to_numpy(), fill_value=0.0)
        target.static[attr] = held.set_axis(maps.constraints.index)


def _expand_dropped(target: pypsa.Components, dropped: pd.Index) -> None:
    """Give each asset of `dropped` in `target` the results PyPSA gives a fixed asset that is
    never active: its capacity and no flow."""
    nominal = nominal_attrs.get(target.name)
    if nominal in target.static:
        target.static.loc[dropped, f"{nominal}_opt"] = target.static.loc[dropped, nominal]
    solved = SOLVED.get(target.name, ["p"])
    for attr, frame in target.dynamic.items():
        if attr in output_attrs(target) and (attr in solved or not frame.empty):
            frame[dropped] = 0.0


def _expanded(n_c: pypsa.Network, n_t: pypsa.Network, maps: SpatialMaps) -> pypsa.Network:
    n_t.calculate_dependent_values()
    n_t.determine_network_topology()
    _expand_buses(n_c, n_t, maps)
    _expand_branches(n_c, n_t, "Line", maps.lines, maps.flipped)
    unflipped = pd.Series(False, index=maps.transformers.index)
    _expand_branches(n_c, n_t, "Transformer", maps.transformers, unflipped)
    _expand_entities(n_c, n_t, maps)
    _expand_constraints(n_c, n_t, maps)
    return n_t


def expand_network(
    n_c: pypsa.Network, n: pypsa.Network, rev: Revision, aggregation: Aggregation
) -> pypsa.Network:
    """Return `n`, built from `rev`, with the results of `n_c`: `n` merged by `aggregation`.

    The returned network has every bus and asset of `n`, at the snapshots of `n_c`, so
    still merged by the time aggregation of `aggregation`, if any. Without a bus or entity
    aggregation, it is `n_c`. Results are spread over the members of each merged bus,
    line or asset by these rules:

    - A bus takes the results of the bus it merged into, but for the load it sheds: its
      share of the demand of its merged bus at each snapshot, so a bus without demand sheds
      none.
    - A line between merged buses, or merged in parallel, takes the flows and capacity of
      the merged line in proportion to its share of their `s_nom`, and its duals. A line
      or transformer within a merged bus keeps its capacity and carries no flow.
    - An asset takes the capacity and flows of the merged asset in proportion to its share
      of their largest capacity, `p_nom_max` or `e_nom_max`, if an extendable candidate,
      or of their capacity, `p_nom` or `e_nom`, if not. Where one has no limit, the
      shares are equal. A generator's flow follows its own `p_max_pu`, so the merged flow
      is kept at each snapshot. A storage unit's state of charge splits by its share of
      energy capacity, its share times its `max_hours`. An asset takes the duals and
      commitment of the merged asset.
    - A load draws its own demand, `p_set` and `q_set`.
    - A global constraint takes the dual of the one it merged into, or 0 where that was
      dropped.
    - An existing asset active in no investment period, or a one-port without a value
      that the entity aggregation drops, keeps its capacity and carries no flow.

    Links and other assets that moved to a merged bus keep their own results.
    """
    if aggregation.bus is None and aggregation.entity is None:
        return n_c
    snapshot = aggregation.snapshot
    template = n.copy() if snapshot is None else cluster_network(n, rev, snapshot)
    return _expanded(n_c, template, SpatialMaps.from_network(n, rev, aggregation))
