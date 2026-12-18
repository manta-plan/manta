<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Manta

--8<-- "README.md:docs-preamble"

Manta builds on existing open-source projects and is designed to support [multiple modelling frameworks](roadmap/what-manta-will-become.md#other-modelling-frameworks).
To learn more about Manta, read [Manta's purpose](user-guide/purpose.md), [The parts of Manta](design/parts.md), and [What Manta will become](roadmap/what-manta-will-become.md).

![Analysts and modellers run studies in a browser. Administrators deploy and run an instance. Modelling tool developers write blocks and playbooks. Manta has three areas: the platform, data, and blocks and playbooks. The platform is built on Prefect, Keycloak, PostgreSQL, and SeaweedFS. Data is built on datarecord and DuckDB. Blocks and playbooks are built on a modelling framework, such as PyPSA, and a solver, such as HiGHS or a proprietary solver. Docker runs the parts of Manta, and each block, in containers. Kubernetes is planned to run them.](static/diagrams/parts-neighbours.drawio.svg){ .diagram }

## Where to start

If you use the web app, start with the [user guide](user-guide/index.md), which takes you through a study from model to results.
[Run your first analysis](howto/run-your-first-analysis.md) shows how to start from a model, define scenarios, run an analysis (a playbook), then inspect the results and report on them.

If you do other work with Manta, follow the pages for your role:

Modelling tool developers
:   [Why blocks and playbooks](design/playbooks/why.md) → [Prepare a modelling framework or workflow for Manta](howto/prepare-for-manta.md) → [Install blocks and playbooks](installation/blocks-and-playbooks.md) → [Write and run a block](howto/write-and-run-a-block.md) → [Write and run a playbook](howto/write-and-run-a-playbook.md)

Data engineers
:   [Data records](design/data/data-records.md) → [The data schema](design/data/schema.md) → [Prepare a PyPSA model for Manta](howto/prepare-pypsa-model.md) → [`datarecord` documentation](https://energy-models.github.io/datarecord/)

Manta developers
:   [Technology choices](design/technology-choices.md) → [Platform](design/index.md#platform) → [Contributing](contributing/index.md) → [Reference](reference/index.md)

Administrators
:   [Deployment](design/deployment/deployment.md) → [Trust boundaries](design/deployment/trust-boundaries.md) → [Full stack](installation/full-stack.md)
