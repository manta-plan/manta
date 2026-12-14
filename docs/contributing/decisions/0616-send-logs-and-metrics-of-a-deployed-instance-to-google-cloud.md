<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 616: Send the logs and metrics of a deployed instance to Google Cloud

| ADR        | 616                                                                                     |
| ---------- | --------------------------------------------------------------------------------------- |
| Status     | Proposed, 7 December 2026                                                               |
| Decided in | [#616](https://github.com/manta-plan/manta/issues/616)                                  |

> [!NOTE]
> This ADR was drafted with AI assistance.
> The author reviews it, and sets the status to "Implemented in" the PR that adds it once that PR has a number.

## Context

The limits of a deployed instance are placeholders: how many playbook runs execute at once, how long a block may run, how long an idle datarecord session lives.
Setting them needs measurements, such as the memory one datarecord session uses and the memory and duration of one playbook run on a given machine type.

A deployed instance gave no such numbers, and little to debug with.

- The VMs ran without a service account, on purpose, so that a compromised instance held no Google Cloud credentials ([ADR 497](0497-inject-instance-settings-from-github.md)).
  Without one, a VM can send nothing to Google Cloud, so the console showed only the CPU usage that the hypervisor sees.
- The only way to read a log was SSH and `docker compose logs`.
- Docker removes the container of a block when the block ends, and its output with it.
  Only the lines that the block logged through Prefect remained.
- Each datarecord session and each block of a playbook run is a container that the backend or Prefect starts while the instance runs.
  Whatever measures an instance has to cover those containers too, not only the services that Compose starts.

The team wants a quick and temporary setup for the instances it runs on Google Cloud today ([#616](https://github.com/manta-plan/manta/issues/616)).
It therefore prefers what Google Cloud provides to monitoring services of its own.

## Decision

A deployed VM runs as a service account that may write logs and metrics and nothing else.
Google Cloud's Ops Agent on the VM sends three things to Cloud Logging and Cloud Monitoring: the VM's journal, which contains the output of every container, the VM's own metrics, and the memory and CPU of each container, which it reads from cAdvisor.

Other options were considered:

- **Docker's `gcplogs` log driver.**
  It sends a container's output to Cloud Logging without an agent.
  Docker refuses to start a container when the driver cannot authenticate, so a missing role would stop the app.
- **The Ops Agent reading Docker's JSON log files.**
  An entry would have the container's ID from the file path and no name or label, and Docker deletes the file of a removed container, possibly before the agent has read it.
- **The Ops Agent's metrics per process, without cAdvisor.**
  They describe a process by its command, and every block and every session is a `python` process, so matching one to a user or a run takes its process ID and the time.
- **Prometheus and Grafana on the VM.**
  They are two more services to run, store data for, and secure.
- **Installing the agent with an OS policy, as the console's install button does.**
  The agent then arrives minutes after the deployment, through a policy per zone that lives outside the repository, and a script still has to write its configuration.
- **Letting the Deploy workflow create the service account.**
  Its identity would need to grant roles in the project, with which it could grant itself any role.

## Design

```text
VM
  containers: services, datarecord sessions, blocks
        │ output, through Docker's journald log driver
        ▼
  journal  ◀── system, Docker daemon, kernel
        │
        ▼
  Ops Agent ───────────── logs ──────────▶ Cloud Logging
        ▲  └─── metrics of the VM and of each container ──▶ Cloud Monitoring
        │ every 10 seconds, 127.0.0.1:4194
  cAdvisor ◀── the kernel's accounting of each container
```

**The VM's identity.**
Each hosting project has a service account `manta-vm-monitoring` with the roles `roles/logging.logWriter` and `roles/monitoring.metricWriter`, and the Deploy workflow's identity may create VMs that run as it.
Someone who administers IAM in the project sets this up once, by hand, with four `gcloud` commands that [Prepare a project](../test-deployment.md#prepare-a-project) lists.
`gcp-ensure-vm.sh` creates a VM with that service account and the two scopes that match the roles.
`gcp-preflight.sh` fails a deployment that would create a VM while the service account is missing or out of the workflow's reach.

**The agent.**
`vm-deploy.sh` installs the Ops Agent with Google's installer, on major version 2, and gives it `docker/conf/ops-agent.yaml` from the commit that is deployed.
A deployment restarts the agent only when that file changed.

**Logs.**
`vm-deploy.sh` installs `docker/conf/docker-daemon.json`, which makes `journald` the log driver of every container, the ones the backend and Prefect start included.
The driver adds a container's name to each entry, and the labels that identify a session's user and project, a block's flow run in Prefect, and a service.
The agent reads the whole journal, so the entries of the system, the Docker daemon, and the kernel arrive in Cloud Logging too, among them the kernel's report of a container it killed for running out of memory.
`docker/conf/journald.conf` turns off the journal's rate limit, which counts every container's output as one service.

**Metrics of each container.**
`docker/compose-deploy.yaml` adds cAdvisor, which reports the memory and CPU of every container with the same labels.
It listens on the VM's loopback address alone, outside the Compose network, so that a block's container cannot reach it.
The agent reads it every 10 seconds, the shortest interval it accepts, and keeps nine metrics.

**Existing VMs.**
A VM keeps the identity it was created with.
On one without a service account, `vm-deploy.sh` sets up none of the above, and the deployment proceeds as before.
[Add monitoring to an existing VM](../test-deployment.md#add-monitoring-to-an-existing-vm) states how to give such a VM the service account.

## Consequences

The memory and CPU of a datarecord session, a block, or a service is a query in Cloud Monitoring, by the container's name or by the user, the project, or the flow run.
The output of every container is searchable in Cloud Logging, and the output of a block outlives its container.
No instance runs a monitoring service of its own, and the whole setup is the deployment scripts and three configuration files in this repository.

A VM now has Google Cloud credentials, which the deployment avoided before.
A compromised instance can write false logs and metrics into the project, and can do nothing else with them.
ADR 497 rejected GCP Secret Manager because the VMs had no service account; this decision gives them one that cannot read a secret, so that option still needs a decision of its own.

Anyone who may read logs in the hosting project can read the output of every container, which includes the backend's and Keycloak's.

cAdvisor reaches the Docker socket, which amounts to root on the VM.
Its image is pinned by digest, and an update is a change to `docker/compose-deploy.yaml`.

Google Cloud bills each log entry and each metric sample beyond its free allowance, so a metric added to `docker/conf/ops-agent.yaml` costs on every VM.

The severity of a container's log entry is the stream the line went to, stdout or stderr, and not how serious the line is, because the `journald` driver records nothing else.

This decision holds for the current deployment, which is one VM for each instance on Google Cloud.
Revisit it when the deployment changes, for example to the [Kubernetes target](../../explanation/planned-changes.md#kubernetes).
The agent and its configuration are specific to Google Cloud, so a deployment elsewhere replaces the agent, and keeps the journal and cAdvisor.
Dashboards and alerts are left for when the measurements show which of them the team needs.
