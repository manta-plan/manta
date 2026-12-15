# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import json
import os
from pathlib import Path
from uuid import UUID

from dotenv import load_dotenv

EXAMPLE_DATA_PREFIX = "example-data"
"""Where the downloaded example datarecord stores are kept, each under
`<prefix>/<store name>`, and copied into projects from."""

EXAMPLE_PROJECT_NAME = "Croatia & Slovenia future energy plan"

ADMIN_EXAMPLE_PROJECT_UUID = UUID("33b9abe3-2f25-4824-89e2-5a3d93671b6c")

EXAMPLE_RUNS: list[dict] = json.loads(Path(__file__).with_name("example_runs.json").read_text())
"""Finished runs of playbooks on example stores, each kept as the snapshot of a run in
each new user's example project that has its store (see Run.snapshot)."""


def example_run_snapshot(run: dict) -> dict:
    """The part of an example run kept as its Run.snapshot. The rest has columns of its own."""
    return {key: run[key] for key in ("store", "status", "revision", "steps", "logs")}


_PYPSA_EUR = (
    "Built with PyPSA-Eur (CC-BY-4.0, The PyPSA-Eur Authors) with this [configuration]"
    "(https://github.com/open-energy-transition/pypsa-eur/blob/dev/pypsa-eur-datarecords/config/"
    "test/config.keep-assets-perfect-hr-si.yaml). For the data sources used in PyPSA-Eur, refer "
    "to the [data inventory]"
    "(https://pypsa-eur.readthedocs.io/en/latest/data_sources/#data-inventory)."
)
_PROCESSED_BY_MANTA = "Processed by the Manta team (CC-BY-4.0, Manta contributors)."
_PYPSA_DOCS = "From the [PyPSA documentation](https://docs.pypsa.org/latest/examples/{page}/) "
_PYPSA_CONTRIBUTORS = "(CC-BY-4.0, PyPSA Contributors)."

EXAMPLE_STORE_DESCRIPTIONS = {
    "HRV-SVN-aggregated": "The model the perfect-foresight solve receives, and its results. "
    f"{_PYPSA_EUR} {_PROCESSED_BY_MANTA}",
    "HRV-SVN-beta": "Inputs for the weather year 2013, a scenario with every offshore wind "
    "candidate 30% cheaper to build in every investment period, and the results of one "
    "capacity-expansion-plus-dispatch run on the base case and one on the scenario. "
    f"{_PYPSA_EUR} {_PROCESSED_BY_MANTA}",
    "HRV-SVN-full-res": f"Unsolved, for the weather year 2013 only. {_PYPSA_EUR}",
    "HRV-SVN-full-res-incl-results": "Inputs for the weather year 2013, and the results of one "
    f"capacity-expansion-plus-dispatch run. {_PYPSA_EUR} {_PROCESSED_BY_MANTA}",
    "ac-dc-meshed": "A small example that solves in under a second. "
    f"{_PYPSA_DOCS.format(page='ac-dc-lopf')}{_PYPSA_CONTRIBUTORS}",
    "model-energy": "A single-node capacity expansion example. "
    f"{_PYPSA_DOCS.format(page='capacity-expansion-planning-single-node')}{_PYPSA_CONTRIBUTORS}",
}
"""The description, with the attribution of its source data, of each example store that
needs one, in Markdown. It replaces the description in the store's `store.json`, so the
example projects copied before the attribution existed show it too."""

ADMIN_USERNAME = "manta-admin"
ADMIN_IDP_SUBJECT = "0b7b2a6e-4c55-4b1e-9d0e-6f3c2a8e5d41"
"""manta-admin's Keycloak id, pinned in docker/conf/manta-realm.json so the user can be
created, and own its example project, before it ever logs in."""


def example_data_seed_enabled() -> bool:
    load_dotenv()
    return os.environ.get("EXAMPLE_DATA_SEED", "false").lower() == "true"


def example_data_stores() -> list[str]:
    """The stores to download from the public bucket. Empty means all of them."""
    load_dotenv()
    return [s for s in os.environ.get("EXAMPLE_DATA_STORES", "").split(",") if s]


def example_project_for_new_users_enabled() -> bool:
    load_dotenv()
    return os.environ.get("EXAMPLE_PROJECT_FOR_NEW_USERS", "true").lower() == "true"
