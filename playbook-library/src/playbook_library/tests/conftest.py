# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Fixtures shared by the tests that run real blocks.

Each test gets one datarecord workspace, closed when it ends, and every revision it
reads or writes is opened on it.
"""

import shutil
from collections.abc import Callable, Iterator
from contextlib import closing
from pathlib import Path
from typing import TYPE_CHECKING

import pytest
from playbook.playbooks import Playbook, apply_settings, playbook_from_doc

from playbook_library import library_catalogue
from playbook_library.examples import inputs_ref
from playbook_library.playbooks import library_playbooks
from playbook_library.public_data import download_public_store

if TYPE_CHECKING:
    import pypsa
    from datarecord import Revision, Store, Workspace


@pytest.fixture(scope="session")
def store_network() -> Callable[["pypsa.Network", "Store"], "Revision"]:
    """Return a function that stores a network as the root revision of a store."""
    from datarecord.tools.pypsa import PyPSA

    def store(n: "pypsa.Network", store: "Store") -> "Revision":
        return store.commit(PyPSA.to_datarecord(n, store.workspace.con), parent=None)

    return store


@pytest.fixture
def workspace() -> Iterator["Workspace"]:
    from datarecord import Workspace

    with closing(Workspace()) as ws:
        yield ws


@pytest.fixture(scope="session")
def store_ogschema_network() -> Callable[["pypsa.Network", str], DataRecord]:
    """Return a function that stores a network, typed for OGSchema, as the root of a new store."""
    from datarecord import Workspace

    from playbook_library.ogschema.pypsa import OGSchema

    def store(n: "pypsa.Network", url: str) -> DataRecord:
        ws = Workspace()
        rev = ws.store(url).commit(OGSchema.to_datarecord(n, ws.con), parent=None)
        return DataRecord(url=url, uuid=rev.id)

    return store


@pytest.fixture
def store_revision(
    tmp_path: Path, workspace: "Workspace", store_network
) -> Callable[["pypsa.Network", str], "Revision"]:
    """Write a network as the root revision of a new store, named `name`, under tmp_path."""

    def write(n: "pypsa.Network", name: str) -> "Revision":
        return store_network(n, workspace.store(str(tmp_path / name)))

    return write


@pytest.fixture(scope="session")
def new_single_period_network() -> Callable[[], "pypsa.Network"]:
    """Return a builder of a network of one bus, one extendable generator and a day of demand."""
    import pandas as pd
    import pypsa

    def build() -> pypsa.Network:
        n = pypsa.Network()
        n.set_snapshots(pd.date_range("2030-01-01", periods=24, freq="h"))
        n.add("Bus", "bus")
        n.add(
            "Generator",
            "gen",
            bus="bus",
            p_nom_extendable=True,
            capital_cost=100.0,
            marginal_cost=10.0,
        )
        n.add("Load", "load", bus="bus", p_set=50.0)
        n.generators["asset_status"] = "candidate"
        return n

    return build


@pytest.fixture
def single_period(store_revision, new_single_period_network) -> "Revision":
    """Store the network that `new_single_period_network` builds."""
    return store_revision(new_single_period_network(), "base")


@pytest.fixture(scope="session")
def new_multi_period_network() -> Callable[[], "pypsa.Network"]:
    """Return a builder of a network of three investment periods, for any fixture scope."""
    import pandas as pd
    import pypsa

    def build() -> pypsa.Network:
        """Build a cheap generator, dearer ones later, and demand doubling in the last period."""
        n = pypsa.Network()
        periods = [2030, 2040, 2050]
        snapshots = pd.MultiIndex.from_product(
            [periods, pd.date_range("2030-01-01", periods=4, freq="h")],
            names=["period", "timestep"],
        )
        n.set_snapshots(snapshots)
        n.investment_periods = periods
        n.add("Bus", "bus")
        for period in periods:
            n.add(
                "Generator",
                f"gen-{period}",
                bus="bus",
                p_nom_extendable=True,
                build_year=period,
                lifetime=30,
                capital_cost=1.0 if period == 2030 else 100.0,
                marginal_cost=10.0,
            )
        n.add("Load", "load", bus="bus", p_set=pd.Series([50.0] * 8 + [100.0] * 4, index=snapshots))
        n.generators["asset_status"] = "candidate"
        return n

    return build


@pytest.fixture
def multi_period_network(new_multi_period_network) -> "pypsa.Network":
    """Build the network of three investment periods that `new_multi_period_network` builds."""
    return new_multi_period_network()


@pytest.fixture
def multi_period(store_revision, multi_period_network) -> "Revision":
    return store_revision(multi_period_network, "periods")


@pytest.fixture(scope="session")
def public_store(tmp_path_factory) -> Callable[[str], Path]:
    """Return a function that downloads a store of the public test data, once a session.

    The function takes the store's folder name in the bucket, and returns its local path.
    """
    stores: dict[str, Path] = {}

    def download(name: str) -> Path:
        if name in stores:
            return stores[name]
        stores[name] = download_public_store(name, tmp_path_factory.mktemp(name))
        return stores[name]

    return download


@pytest.fixture
def public_revision(
    tmp_path: Path, public_store, workspace: "Workspace"
) -> Callable[[str], "Revision"]:
    """Return a function that copies a store of the public test data under `tmp_path`.

    The function takes the store's folder name, and opens its `base` revision.
    """
    from playbook.blocks.run import open_revision

    def copy(name: str) -> "Revision":
        store_dir = tmp_path / name
        shutil.copytree(public_store(name), store_dir)
        return open_revision(workspace, inputs_ref(store_dir))

    return copy


@pytest.fixture
def hrv_svn_aggregated(public_revision) -> "Revision":
    """Copy Croatia and Slovenia in 730 segments a period, over three investment periods."""
    return public_revision("HRV-SVN-aggregated")


@pytest.fixture
def model_energy(public_revision) -> "Revision":
    """Copy PyPSA's model-energy example, a year at 3-hourly resolution."""
    return public_revision("model-energy")


@pytest.fixture
def tuned_playbook() -> Callable[..., Playbook]:
    """Build a library playbook with its default settings, some of them replaced.

    The fixture takes the name of the playbook, then the settings to replace, by step id
    and setting name. Every other setting is as the library ships it. A block that
    cannot be imported is known from the committed catalogue.
    """

    def tune(name: str, settings: dict[str, dict] | None = None) -> Playbook:
        shipped = library_playbooks()[name]
        defaults = shipped.default_settings
        replaced = {
            step: {**defaults.get(step, {}), **value} for step, value in (settings or {}).items()
        }
        playbook = playbook_from_doc(shipped.doc, catalogue=library_catalogue())
        return apply_settings(playbook, {**defaults, **replaced})

    return tune
