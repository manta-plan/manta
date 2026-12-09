<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Manta

--8<-- "README.md:docs-preamble"

Manta is a web platform for energy system studies.
A study in Manta is a project.
Its stages are: sign in, open a project, bring in a model, define scenarios, run a playbook, inspect the results, and report on them.
The [user guide](user-guide/index.md) describes each stage and what the web app supports in it.

## The parts of Manta

The diagram below shows the parts of Manta in their three areas, and the order in which a study uses them.

![An analyst or modeller works in the web app. The web app asks the backend for projects and runs. The backend starts a run on the runner. The runner runs each block of a playbook library. Each block reads and saves layers of the data record. The web app reads models and results from the data record through the datarecord session. The web app, the backend, and the runner are the platform. The playbook library and the playbook package are the area of blocks and playbooks, which also runs without the platform. Other playbook libraries are planned.](static/diagrams/parts-overview.drawio.svg){ .diagram }

The platform is the application that a user works in.
Blocks and playbooks are the analyses that a run performs, and they also run without the platform.
A [data record](user-guide/concepts.md) stores a project's model and results in layers.
For more detail on each part and what is built today, see [The parts of Manta](explanation/parts.md).

## Where to start

Each list below is a reading path: the pages for one kind of reader, in reading order.
Find the reader closest to you, and read as far down the list as you need.

### Everyone

This path is for funders, stakeholders, project managers, and technical leads who want to know what Manta is.

1. [Manta's purpose](user-guide/purpose.md) explains the problem Manta answers.
2. [The parts of Manta](explanation/parts.md) describes what Manta is made of and what is built today.
3. [Users and scope](user-guide/scope.md) describes Manta's target users and where it is meant to run.
4. [What Manta will become](explanation/roadmap/what-manta-will-become.md) describes the parts that are designed and not built, with the milestone of each.

### App users

This path is for analysts and modellers who use the web app.

1. The [user guide](user-guide/index.md) describes a study from model to results, and what the web app supports today.
2. [Start and follow a run](howto/start-and-follow-a-run.md) shows how to run a playbook on a model.
3. [Prepare a PyPSA model for Manta](howto/prepare-pypsa-model.md) shows how to store a PyPSA model as a data record that Manta can open.
4. [What Manta will become](explanation/roadmap/what-manta-will-become.md) describes the features that are planned and not in Manta today.

### Modelling tool developers

This path is for maintainers of a modelling framework, and for authors of blocks and playbooks.

1. [The parts of Manta](explanation/parts.md) shows where blocks and playbooks sit, and which parts you can leave alone.
2. [Prepare a modelling framework or workflow for Manta](howto/prepare-for-manta.md) shows how to split a workflow into blocks.
3. [Blocks and playbooks](installation/blocks-and-playbooks.md) shows how to install `playbook` and run an example on your laptop.
4. [Blocks, playbooks and the catalogue](explanation/playbooks/blocks-and-playbooks.md) explains why a block is described as data.
5. The [playbook and playbook-library guide](contributing/playbook.md) sets out how to add a block.
6. The [playbook syntax](reference/playbook/syntax.md) and the [`playbook` reference](reference/playbook/api.md) list every key and call.

### Data engineers

This path is for people who work on datarecord, on the schema, or on data that goes into Manta.

1. [The parts of Manta](explanation/parts.md) shows where a data record sits, and which parts read it.
2. [Concepts](user-guide/concepts.md) defines a data record and its layers.
3. [Describe your model data as a schema](howto/prepare-for-manta.md#describe-your-model-data-as-a-schema) shows how a framework's data becomes a schema.
4. [Prepare a PyPSA model for Manta](howto/prepare-pypsa-model.md) shows how to write a model to a data record.
5. The [datarecord documentation](https://energy-models.github.io/datarecord/) covers the package that stores a data record.
6. The [datarecord-session guide](contributing/datarecord-session.md) covers the service that serves a data record to the web app.

### Manta developers

This path is for developers who change the platform.
If you work on the backend or the runner, read these pages:

1. [The parts of Manta](explanation/parts.md) shows the parts and how a study moves through them.
2. [Architecture](explanation/platform/architecture.md) explains the services, and what one part may assume about another.
3. [Orchestration with Prefect](explanation/platform/orchestration.md) explains how Manta runs a playbook with Prefect.
4. [Run lifecycle](explanation/platform/run-lifecycle.md) explains where a run is checked, and what happens when it fails.
5. [Backend](installation/backend.md) shows how to set up the backend, and the [backend guide](contributing/backend.md) sets out how to change it.
6. The [REST API reference](reference/backend/rest-api.md) lists every route.

If you work on the web app, read these pages:

1. [The parts of Manta](explanation/parts.md) shows the parts and how a study moves through them.
2. [Architecture](explanation/platform/architecture.md) explains the services that the web app talks to.
3. [Frontend](installation/frontend.md) shows how to set up the web app, and the [frontend guide](contributing/frontend.md) sets out how to change it.
4. The [REST API reference](reference/backend/rest-api.md) lists every route.

### Operators

This path is for people who deploy and run Manta, and for people who review its security.

1. [The parts of Manta](explanation/parts.md) shows what an instance is made of, and the projects it is built on.
2. [Deployment topology](explanation/deployment/deployment.md) explains how the parts are set up on one machine.
3. [Users and scope](user-guide/scope.md#data-and-security) states which data Manta is designed to handle.
4. [What Manta will become](explanation/roadmap/what-manta-will-become.md#kubernetes) lists what a deployment on Kubernetes requires.
5. [Full stack](installation/full-stack.md) shows how to start every part on one machine.
6. [Test deployment](contributing/test-deployment.md) shows how the core team sets up its test instance.
