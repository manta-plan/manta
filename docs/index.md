<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Manta

--8<-- "README.md:docs-preamble"

Manta is a web platform for energy system studies.
A study in Manta is a project.
Its stages are: sign in, open a project, bring in a model, define scenarios, run a playbook, inspect the results, and report on them.
The [user guide](user-guide/index.md) describes each stage.
The [roadmap](roadmap/index.md#what-the-web-app-supports-today) lists what the web app supports in each stage.

## The parts of Manta

The diagram below shows the parts of Manta in their three areas and the order in which a study uses them.

![An analyst or modeller uses the web app. The web app and the backend ask each other for projects and runs. The backend starts and follows a run on the runner. The runner runs each block of a playbook, and a playbook library supplies the blocks. Each block reads and saves layers of the data record. The web app reads models and results from the data record through the datarecord session. The backend keeps track of the revisions of the data record. The web app, the backend, the runner, and the datarecord session are the platform. A playbook, the playbook library, and the playbook package are the area of blocks and playbooks, which also runs without the platform. Other playbook libraries are planned.](static/diagrams/parts-overview.drawio.svg){ .diagram }

The platform is the application that a user works in.
Blocks and playbooks are the analyses that a run performs.
They also run without the platform.
A [data record](user-guide/concepts.md) stores a project's model and results in layers.
For more detail on each part and what is built today, see [The parts of Manta](explanation/parts.md).

## Where to start

Each list below is a reading path: the pages for one kind of reader, in reading order.
Find the reader closest to you and read as far down the list as you need.

### Everyone

This path is for every reader who wants to know what Manta is, whatever their role.
Funders, stakeholders, and project managers may need no other path.

1. [Manta's purpose](user-guide/purpose.md) explains the problem Manta answers.
2. [The parts of Manta](explanation/parts.md) describes what Manta is made of and what is built today.
3. [Users and scope](user-guide/scope.md) describes Manta's target users and where it is meant to run.
4. [What Manta will become](roadmap/what-manta-will-become.md) describes the parts that are designed and not built, with the milestone of each.
5. [AI in Manta](roadmap/ai.md) describes how AI helps with a study today and what we plan to add.
6. [Technology choices](explanation/technology-choices.md) explains why Manta is built on each of its main technologies and what each choice costs.

### App users

This path is for analysts and modellers who use the web app.

1. The [user guide](user-guide/index.md) describes a study from model to results.
2. The [roadmap](roadmap/index.md#what-the-web-app-supports-today) lists what the web app supports today and what we plan to add to each stage.
3. [Start and follow a run](howto/start-and-follow-a-run.md) shows how to run a playbook on a model.
4. [Prepare a PyPSA model for Manta](howto/prepare-pypsa-model.md) shows how to store a PyPSA model as a data record that Manta can open.
5. [What Manta will become](roadmap/what-manta-will-become.md) describes the features that are planned and not in Manta today.
6. [AI in Manta](roadmap/ai.md) describes what you can ask the assistant in the web app today and the work we plan for it to do.

### Modelling tool developers

This path is for people who maintain a modelling framework, a workflow, or a tool that a workflow uses and want to run it in Manta.

1. [The parts of Manta](explanation/parts.md) shows where blocks and playbooks sit and which parts you can leave alone.
2. [Why blocks and playbooks](explanation/playbooks/why.md) explains why you would describe a workflow as blocks and a playbook, with or without Manta.
3. [Blocks and playbooks](installation/blocks-and-playbooks.md) shows how to install `playbook` and run an example on your laptop.
4. [Write and run a block](howto/write-and-run-a-block.md) shows how to write a block of your own and run it from a terminal.
5. [Write and run a playbook](howto/write-and-run-a-playbook.md) shows how to chain blocks into a playbook and run it from Python.
6. [Prepare a modelling framework or workflow for Manta](howto/prepare-for-manta.md) shows how to split a workflow into blocks.
7. [Blocks, playbooks, and the catalogue](explanation/playbooks/blocks-and-playbooks.md) explains why a block is described as data.
8. [Environments and playbook libraries](explanation/playbooks/environments.md) explains how a block gets its dependencies and how a playbook library reaches Manta.
9. The [playbook and playbook-library guide](contributing/playbook.md) sets out how to add a block.
10. The [playbook syntax](reference/playbook/syntax.md) and the [`playbook` reference](reference/playbook/api.md) list every key and call.

### Data engineers

This path is for people who work on `datarecord`, on the schema, or on data that goes into Manta.

1. [The parts of Manta](explanation/parts.md) shows where a data record sits and which parts read it.
2. [Data records](explanation/data/data-records.md) explains what a data record is and why Manta keeps a study's data this way.
3. [The data schema](explanation/data/schema.md) describes the schema of a data record today and the parts that depend on it.
4. [How the web app reads a data record](explanation/data/reading.md) follows a query from the browser to a project's data.
5. [Describe your model data as a schema](howto/prepare-for-manta.md#describe-your-model-data-as-a-schema) shows how a framework's data becomes a schema.
6. [Prepare a PyPSA model for Manta](howto/prepare-pypsa-model.md) shows how to write a model to a data record.
7. The [`datarecord` documentation](https://energy-models.github.io/datarecord/) covers the package that stores a data record.
8. The [datarecord-session guide](contributing/datarecord-session.md) covers the service that serves a data record to the web app.

### Manta developers

This path is for developers who change Manta's own code.
If you work on the backend or the runner, read these pages:

1. [The parts of Manta](explanation/parts.md) shows the parts and how a study moves through them.
2. [Architecture](explanation/platform/architecture.md) explains the services and what one part may assume about another.
3. [The backend](explanation/platform/backend.md) explains the services inside the backend and the work it leaves to other parts.
4. [Orchestration with Prefect](explanation/platform/orchestration.md) explains how Manta runs a playbook with Prefect.
5. [Run lifecycle](explanation/platform/run-lifecycle.md) explains where a run is checked and what happens when it fails.
6. [Backend](installation/backend.md) shows how to set up the backend.
   The [backend guide](contributing/backend.md) sets out how to change it.
7. The [REST API reference](reference/backend/rest-api.md) lists every route.

If you work on the web app, read these pages:

1. [The parts of Manta](explanation/parts.md) shows the parts and how a study moves through them.
2. [Architecture](explanation/platform/architecture.md) explains the services that the web app talks to.
3. [How the web app reads a data record](explanation/data/reading.md) follows a query from the browser to a project's data.
4. [Frontend](installation/frontend.md) shows how to set up the web app.
   The [frontend guide](contributing/frontend.md) sets out how to change it.
5. The [REST API reference](reference/backend/rest-api.md) lists every route.

### Administrators

This path is for people who deploy and run Manta and for people who review its security.

1. [The parts of Manta](explanation/parts.md) shows what an instance is made of and the projects it is built on.
2. [Deployment](explanation/deployment/deployment.md) explains where Manta runs today and what each place requires.
3. [Trust boundaries](explanation/deployment/trust-boundaries.md) explains whose code runs where and what that code can reach.
4. [Technology choices](explanation/technology-choices.md) explains why Manta is built on each of its main technologies.
5. [What Manta will become](roadmap/what-manta-will-become.md#deployment-and-security) describes the planned deployment on Kubernetes and on an organisation's own servers.
6. [Full stack](installation/full-stack.md) shows how to start every part on one machine.
7. [Test deployment](contributing/test-deployment.md) shows how the core team sets up its test instance.
