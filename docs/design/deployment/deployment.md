---
tags:
  - Administrators
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Deployment

Manta runs today as a Docker Compose stack in two places: a developer's laptop and one virtual machine for each hosted instance.
This page explains what each place needs, what stays the same between them, and how a change to a running system is rolled out.
It is for administrators who know containers.
It assumes you have read [The parts of Manta](../parts.md).
The [Installation](../../installation/index.md) pages show how to start the stack on a laptop.
We plan to run Manta on Kubernetes as well.
[Kubernetes](#kubernetes) describes that target.

Two things differ between targets: how a block environment becomes an image that a worker can start and what creates the work pools, the workers, and the deployments (the **apply layer**).
The flows, the backend, and the blocks stay the same on every target.
For how a block environment becomes an image, see [Environments and playbook libraries](../playbooks/environments.md).

## On a laptop

!!! warning "Work in progress: diagram"

    A diagram is planned here: Manta on a laptop.
    It answers what the Compose stack starts, for administrators.

The local stack is Docker Compose, from `docker/compose-dev-services.yaml`.
[Architecture](../platform/architecture.md#the-running-system) draws its services and the connections between them.

The stack is its own apply layer.
The `playbooks-provision` service creates the pools and deployments.
The two workers are Compose services as well.
Compose starts the workers, not the backend, so the backend and the workers can each restart without the other noticing.
The development Compose files set no restart policy, so a crashed service stays visible rather than restarting quietly.

The backend runs either as a process on the host or as a Compose service, from `docker/compose-dev-backend.yaml`, which `docker/compose-dev-fullstack.yaml` includes.
Only the backend in Compose reaches the datarecord session containers, because it calls them by container name on the stack's `sessions` network.

The block worker starts each block container through the host's Docker socket.
Those containers are siblings of the Compose services.
They join the stack's `default` network so that they can reach the object store.
Access to the Docker socket gives control of the host's Docker, which is acceptable for a development stack only.

The backend's integration tests start the same services from `docker/compose-test-services.yaml`.
That file is loaded on top of the development services, under its own Compose project name, `manta-test`.
It runs blocks from a test block library in a slim image instead of building the PyPSA one.
`docker/.env.test` gives every service a random host port.
You can therefore run the tests while a development stack is running.

Whatever manages the infrastructure starts the workers, not the backend.
The backend and the workers can therefore each restart without the other noticing.

## On one virtual machine

!!! warning "Work in progress"

    This section is an outline.
    The points below show its planned content, but the text is still to write.

!!! warning "Work in progress: diagram"

    A diagram is planned here: Manta on one virtual machine.
    It answers what runs where on the hosted instance and what is open to the internet, for administrators.

- Each hosted instance is one virtual machine on Google Cloud, at `<vm_name>.manta-plan.org`.
  [Test deployment](../../contributing/test-deployment.md) shows how the core team deploys it.
- The machine runs the Compose stack of a laptop, from `docker/compose-dev-fullstack.yaml`, with `docker/compose-deploy.yaml` layered on top by `scripts/deploy/vm-deploy.sh`.
  The backend and the frontend run as containers there too.
  cAdvisor reports the memory and CPU of each container.
- The machine builds no image.
  It checks out the commit for its Compose files and pulls the images that `.github/workflows/publish-images.yml` pushed to GitHub Container Registry for that commit.
- Only the frontend's Caddy publishes ports, 80 and 443.
  Caddy gets a Let's Encrypt certificate for the domain, serves the web app, and sends `/v1` to the backend and `/quack` to the user's datarecord session.
- The settings come from `backend/.env` in the checkout and then from `/etc/manta/instance.env`, which wins.
  The Deploy workflow writes that file with the names in `scripts/deploy/instance-env.list`.
  For each name, it takes the input of the workflow run if one is filled in, then the GitHub secret, then the GitHub variable.
- Compared with a laptop, the machine restarts every long-lived service after a reboot and publishes no port but Caddy's.
  When the machine runs as a service account, which `scripts/deploy/gcp-ensure-vm.sh` gives every new one, it sends its logs and metrics to Google Cloud.
  `scripts/deploy/vm-deploy.sh` skips that monitoring on a machine without one.

## From code to a running container

!!! warning "Work in progress"

    This section is an outline.
    The points below show its planned content, but the text is still to write.

!!! warning "Work in progress: diagram"

    A diagram is planned here: From code to a running container.
    It answers how a change, or a playbook library, becomes an image that runs, for administrators.

- On a laptop, Compose builds Manta's own images from the checkout.
- For a hosted instance, `.github/workflows/deploy.yml` runs by hand.
  `.github/workflows/deploy-staging.yml` also runs it on every push to a release branch, which is a branch named `release/mvp-beta-*`, and deploys to `staging.manta-plan.org`, each time with the data and the accounts of that instance deleted first.
  The release instance, `app.manta-plan.org`, takes only commits of a release branch, and only from a run started by hand.
  [Test deployment](../../contributing/test-deployment.md#the-release-instance) describes both instances.
- `.github/workflows/publish-images.yml` builds five images for the commit: the backend, the frontend, the runner, the block image of `pypsa`, and the datarecord session.
  It skips an image that exists already for the commit.
- `playbook-library` is in the backend image and in the block image, so a change to a block or a playbook reaches the instance as new images of both.
- `scripts/deploy/vm-deploy.sh` pulls the images and starts the stack, then the `playbooks-provision` service creates or updates the pools and the deployments.

## Kubernetes

!!! warning "Planned"

    Currently Manta has no Kubernetes deployment.
    This section describes the planned production target.
    [What Manta will become](../../roadmap/what-manta-will-become.md#kubernetes) names its milestone and the issues that track it.

On Kubernetes, each block step runs as a Kubernetes Job.
The block worker runs no flow itself.
It watches its work pool and creates a fresh pod for each step from the step's image.
Kubernetes removes the pod afterwards.

!!! warning "Work in progress: diagram"

    A diagram is planned here: Manta on Kubernetes.
    It answers what runs in which namespace, for administrators.
    It replaces the flowchart below.

```mermaid
flowchart TB
    subgraph app["Control namespace"]
        api["Backend"]
        prefect["Prefect server"]
    end
    subgraph exec["Execution namespace"]
        pw["Playbook worker<br/>(process pool)"]
        bw["Block worker<br/>(kubernetes pool)"]
        job1["Job: one step,<br/>pod from the pypsa image"]
        job2["Job: one step,<br/>pod from another image"]
    end
    pg[("Postgres<br/>(Manta and Prefect databases)")]
    s3[("Object store")]
    registry[("Container registry")]

    api --> pg
    api --> prefect
    api --> s3
    prefect --> pg
    pw --> prefect
    bw --> prefect
    bw -- "creates" --> job1
    bw -- "creates" --> job2
    job1 --> s3
    job2 --> s3
    job1 -. "pulls image" .-> registry
    job2 -. "pulls image" .-> registry
```

The diagram reads from the top.
The backend and the Prefect server run in one namespace; the workers and the step pods run in another.
Each step pod reaches only the Prefect API and the object store.
It pulls its image from a registry.

The playbook flow stays on a process pool on Kubernetes too.
As a Kubernetes Job, a `run-playbook` flow run would be a pod idling for hours, exposed to eviction and node drains.
If that pod stopped, its run would fail while its steps carried on without a parent.
A long-lived process worker avoids this: it uses little CPU, starts a run at once, and stays up.
The steps, on the other hand, run as Kubernetes Jobs.
Each step gets its own pod, so no compute sits idle between runs.
One Prefect server serves pools of both types without any change to the flows.

The table compares the Compose stack with Kubernetes:

| Aspect                              | Compose stack                       | Kubernetes                                |
| ----------------------------------- | ----------------------------------- | ----------------------------------------- |
| An environment is                   | An image built on a laptop, or pulled from a registry on the hosted instance | An image pulled from a registry |
| The block pool type                 | `docker`                            | `kubernetes`                              |
| The playbook pool type              | `process`                           | `process`                                 |
| A step runs in                      | A fresh container                   | A fresh pod, as a Job                     |
| Pools, workers, and deployments come from | `docker/` and `runner.deploy`  | Kubernetes manifests and `runner.deploy`  |
| Data passes between steps through   | The object store                    | The object store                          |
| Steps are isolated by               | Containers                          | Pods                                      |

The flows, `run_deployment`, and the backend's reads from Prefect stay the same.
Moving to Kubernetes changes the deployment target, not the architecture.

### What running on Kubernetes requires

Running on Kubernetes requires four changes:

- The [work pool](../platform/orchestration.md#work-pools-and-workers) for blocks changes to the type `kubernetes`, so that each step runs in a pod of its own.
  The pool for playbooks stays a `process` pool.
- Kubernetes manifests create the workers, with the image, namespace, service account, secrets, and resource limits of each, in a repository of their own.
- Blocks declare their [resource requirements](../../roadmap/what-manta-will-become.md#resource-requirements).
- Each step pod gets credentials for the data of its own run only.
  A network policy allows the pod to reach only the Prefect API and the object store.

Four prerequisites are already in place.
Data records are in the object store, so a new pod with an empty disk can read its input.
Each step reports its result to the Prefect server, so the playbook worker can read that result from another machine.
Both Prefect deployments record their flow as a module path, which resolves the same way inside any image that installs `runner`.
The hosted instance already pulls its block image from a container registry.

## Changing a running system

A running system can change in four ways, each with a different cost:

| Change                                    | What it currently needs                                                                                           |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| A new or changed playbook                 | Only a new `playbook-library` in the backend.                                                                   |
| A new or changed block in an environment that exists | A regenerated catalogue, a rebuilt block image, a rerun of `playbooks-provision`, and a new `playbook-library` in the backend. |
| A new environment                         | A pixi environment in `playbook-library`, a Compose service that builds its block image, a new entry in `MANTA_ENV_IMAGES`, and a rerun of `playbooks-provision`. The hosted instance also needs an entry for the image in `.github/workflows/publish-images.yml` and in `docker/compose-deploy.yaml`. |
| A new version of an environment's dependencies | A rebuilt block image under the same tag and a rerun of `playbooks-provision`.                          |

`playbooks-provision` pins each `MANTA_ENV_IMAGES` tag to the digest of the image built under it and gives the pinned images to the `run-playbook` deployment.
A step then runs in the build that provisioning pinned, which lets Manta [reuse an earlier output](../platform/run-lifecycle.md#reusing-an-earlier-output) of the same block.
Every change but a playbook therefore needs `playbooks-provision` to rerun: until it does, steps keep running the images it pinned last.
`docker compose up` and `scripts/deploy/vm-deploy.sh` both rerun it.
The playbook worker needs no restart, because each run gets the pinned images from its deployment.
No change needs a new pool or worker, because one docker pool serves every environment.

The cost that remains comes from where the playbook library lives.
Because `playbook-library` is in the Manta repository, a change to it also changes the backend image and the block image.
[What Manta will become](../../roadmap/what-manta-will-become.md#playbook-libraries-outside-this-repository) describes how a playbook library is meant to reach a running system on its own.

## Scaling

Each playbook run is one flow run on the playbook worker, which mostly waits for its steps.
One playbook worker can therefore run many playbooks at once.
The number of playbooks has no effect on the infrastructure.

Three values bound how many runs go at once, listed in the order you would reach for them:

1. The work pool's concurrency limit, set in Prefect, caps the flow runs of a pool that run at once.
2. The worker's own limit caps the flow runs one worker process takes.
3. The number of worker replicas sets the total capacity.

Manta runs one worker of each kind.
It sets the first of these limits on the playbooks pool, from the `MANTA_MAX_CONCURRENT_PLAYBOOK_RUNS` variable.
A run started beyond that limit [waits in Prefect](../platform/orchestration.md#how-many-playbooks-run-at-once) until a slot frees up.
To keep one user from filling that queue, the backend refuses a run from a user who already has `MANTA_MAX_CONCURRENT_RUNS_PER_USER` active runs.

The blocks pool has no limit of its own.
One [memory limit and one CPU limit](../platform/orchestration.md#how-much-memory-and-cpu-a-block-may-use) apply to every block container.
A playbook runs one block at a time, so the blocks of all runs together use at most `MANTA_MAX_CONCURRENT_PLAYBOOK_RUNS` times the memory limit.

Because a long playbook holds a slot on the playbook worker for its whole length, the limits of the playbook pool follow the number of playbooks expected at once, not the number of steps.

The compute for steps scales to zero between runs without any configuration, because containers and pods are created per step and removed afterwards.
That suits the expected load: many runs at once, such as twenty scenario variants started together, then nothing overnight.

Workers do not scale themselves, because a worker is a polling loop.
One docker or Kubernetes worker starts many steps at once.
The bounds are the pool limit and the machine or cluster.
For a process pool, the worker replicas are the capacity.
A tool such as KEDA could scale them on the length of Prefect's queue.
Prefect Cloud offers serverless pools, which need no worker, but a self-hosted Prefect server has none.

The hosted instance uses the same `docker` pool as a laptop.
That pool isolates each step in its own container, as Kubernetes does, without a cluster.

## Testing on each target

Each level of tests replaces one more part with a real one:

- The `runner` unit tests replace `run_deployment` with a stub, so they need no Prefect server and no Docker daemon.
- The `playbook` tests run playbooks in one process with `LocalBlockRunner`, on fake blocks.
- The `playbook-library` tests run each block and a whole playbook on a tiny network.
- The backend's integration tests start the services of the Compose stack, with a real Prefect server, real Postgres, and a real object store.

The tests run on synthetic data that the test code generates, such as small PyPSA networks.
Production grid data is never used outside production.

Nothing currently tests a Kubernetes target.
What differs from the tested path is confined to the pool type, the manifests, and the Job specification.

## Which target a change reaches

You can now judge which target a change touches.
A change to a flow or a block reaches every target.
A change to a pool type, an image, or a manifest reaches only one.
For the security of the execution tier and whose code runs where, see [Trust boundaries](trust-boundaries.md).
