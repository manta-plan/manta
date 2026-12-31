---
tags:
  - Administrators
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Trust boundaries

This page explains which part of Manta runs where, what it can reach, and where untrusted data enters.
It is for administrators and reviewers of Manta's security.
It assumes you have read [The parts of Manta](../parts.md).

!!! warning "Work in progress"

    This page is an outline.
    The points below show its planned content, but the text is still to write.

!!! warning "Work in progress: diagram"

    A diagram is planned here: Trust boundaries.
    It answers whose code runs where and what crosses each boundary, for administrators.

## Whose code runs where

- The browser runs the web app, which the frontend's Caddy serves as static files.
- The platform's services run code from the Manta repository and from well-established open-source projects: the backend, the two workers and the provisioning step from `runner`, Postgres, the second Postgres server that holds the chat's index of the docs, SeaweedFS, the Prefect server, and Keycloak.
  On the hosted instance each runs as a container of the Compose stack, and so does cAdvisor.
  [Deployment](deployment.md) describes the stack in each place it runs.
- A block container runs the code of a playbook library and of its dependencies, one container for each step.
  The block worker starts it through the host's Docker socket.
- A datarecord session container runs the SQL queries that the web app sends, one container for each user and project.
  The backend starts it through the host's Docker socket.

## What each part can reach

!!! warning "Work in progress"

    This section is to be completed after we have replaced the prototype MVP deployment with a real one.

## Where untrusted data enters

- On the hosted instance, every request from the browser enters through the frontend's Caddy.
  Caddy sends `/v1` to the backend and `/quack` to the user's datarecord session.
- Caddy forwards a `/quack` request only after the backend checks the user's token and project.
  Caddy removes those headers before the request reaches the session.
- A run's inputs and settings come from the browser.
  The backend checks them against the playbook before it dispatches anything.
- A change to a data record comes from the browser as a changeset.
  Caddy refuses a changeset over 10 MB.
- A guest can sign in when `GUEST_LOGIN_ENABLED` is on.
  The backend limits guest sign-ins by the client address that Caddy sets.
- A user cannot import a model file today.
  The data records of the example project of each new account are a copy of the example data.
  The backend downloads that data from a public bucket at its first start, when `EXAMPLE_DATA_SEED` is on.
- The backend calls two more outside services when they are set up:
    - The chat sends each question to the language model provider at `CHAT_BASE_URL`, with the earlier messages and the results of its lookups.
      It is off unless `CHAT_ENABLED` is on.
    - The feedback dialog posts to the script at `FEEDBACK_SCRIPT_URL`.
      The backend answers `503` when it is not set.
- With `MCP_ENABLED` on, a user can connect an AI assistant of their own at `/v1/mcp`.
    - The assistant shows a personal token, which only reads, works only there, and lasts 7 days.
      The backend stores its hash, and checks with Keycloak at most 5 minutes apart that the account is still enabled.
    - With `MCP_OAUTH_RESOURCE_URL` set as well, Keycloak has a client `manta-mcp`, through which the user can sign in from the assistant instead.
      Its access token lasts 5 minutes and names only the MCP server as its audience, so the other routes refuse it.
      The client has no secret, so any program can start a sign-in with its ID.
      Keycloak therefore requires PKCE, asks the user for consent the first time, and returns the user only to their own computer or to Claude on the web.
    - Currently nobody can sign in this way on a deployed instance, because Keycloak runs in development mode there and is not reachable from outside.
      We plan to change both in [#331](https://github.com/manta-plan/manta/issues/331).
    - The assistant sends what it reads, such as run names and logs, to a provider that the user picks and Manta does not know.
    - A log or a name can hold text that tries to instruct the assistant, so no tool changes anything.
- With the chat on, the docs ingest downloads the PyPSA user guide from docs.pypsa.org on every deployment and stores it in the docs index.
  The download holds only public pages, and the chat cites each page it uses.
- The hosted instance pulls its images from GitHub Container Registry and the third-party images from their own registries.

## The data Manta handles

- [Users and scope](../../user-guide/scope.md#data-and-security) states the data that Manta handles today and is designed to handle later.
- Today Manta uses public data only and collects no personal information beyond what a sign-in needs.

## Security of the execution tier

The execution tier is where block code runs.
Its security depends on how the parts are placed.
These rules matter most once Manta handles confidential data, which the [scope](../../user-guide/scope.md#data-and-security) sets for a later release.

The Prefect server is internal, because it has no sign-in for end users and its UI shows every run.
It refuses any request without the shared Prefect API login, which every service that calls it holds.
A block container gets the Prefect API address and login and the object store address and credentials.
It gets no credentials for the application database or the identity provider.

Third-party block code runs inside this tier, so these rules and the planned rules below are what contain it.
[Open questions](../../roadmap/open-questions.md#the-trust-boundary-for-third-party-blocks) lists what is still to decide about it.

### Planned rules

!!! warning "Planned"

    This section describes work that is not built yet.
    [What Manta will become](../../roadmap/what-manta-will-become.md#kubernetes) lists the work it needs.

We plan three more rules for a deployment on Kubernetes:

- Block pods run in their own namespace.
  A network policy lets them reach only the Prefect API and the object store.
- Each pod gets credentials scoped to its own run's data, rather than to the whole bucket.
- Each step has its own pod, so one run cannot read another's memory or scratch disk.

## Third-party blocks

Every block in the MVP is written by the Manta team and is in the Manta repository, so every block passes the project's code review.
[Open questions](../../roadmap/open-questions.md#the-trust-boundary-for-third-party-blocks) lists what is still to decide about third-party blocks.

### Blocks from the community and from an organisation

!!! warning "Planned"

    This section describes work that is not built yet.
    [What Manta will become](../../roadmap/what-manta-will-become.md#playbook-libraries-outside-this-repository) lists the work it needs.

We expect every block and playbook in `playbook-library` to stay in a repository that the community owns and reviews in M4 as well.
A contributed block or playbook then passes peer review and security checks there.

We plan for an organisation that deploys Manta on its own servers to add its blocks to a fork of `playbook-library`, or to register a playbook library of its own with its deployment.
The security checks of those blocks are then the responsibility of that organisation.
Such an organisation can contract a service provider, such as Open Energy Transition, to deploy, maintain, and secure Manta.

In M5 we plan to investigate a marketplace of blocks and playbooks, with a structure for governance, security, and maintenance.
