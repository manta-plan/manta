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
- [Test deployment](test-deployment.md): the core team's internal test instance.
- [Architecture decisions](decisions/index.md): the decisions about how Manta is built, and when to record a new one.

For a guide to one task, such as running a playbook through the REST API, see the [how-to guides](../howto/index.md).

--8<-- "CONTRIBUTING.md:docs-general"
