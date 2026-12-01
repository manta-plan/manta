<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Contributing

These pages are for anyone who changes Manta: the core team, energy modellers, and outside contributors.
Start with the conventions below, then open the page for the part of the repository you are changing.

- [Backend](backend.md): change the database schema, lint and test the FastAPI backend, and its coding standards.
- [Frontend](frontend.md): format, lint, and type-check the React frontend.
- [playbook and playbook-library](playbook.md): the rules both modelling packages keep, and how to test them.
- [datarecord-session](datarecord-session.md): the conventions of the datarecord session service, and how to lint and test it.
- [runner](runner.md): configure and test the Prefect runtime that executes playbooks.
- [Documentation](docs.md): build this site, refresh the REST API reference, and find the writing rules.
- [Run a playbook through the REST API](manual-run.md): run a playbook on real model data on the local stack, without the web app.
- [Test deployment](test-deployment.md): the core team's internal test instance.
- [Architecture decisions](decisions/index.md): the decisions about how Manta is built, and when to record a new one.

--8<-- "CONTRIBUTING.md:docs-general"
