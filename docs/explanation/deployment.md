<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Deployment topology

Manta is designed to run the same code on a developer's machine, on a cloud service, and inside a client's own Kubernetes cluster.
This page explains what stays the same between those targets, what differs, and how each change to a running system is rolled out.
Currently you can run Manta only as the local Docker Compose stack.
The [Installation](../installation/index.md) pages show how to start it.

The flows, the backend, and the blocks stay the same on every target.
Only two things differ: how a block environment becomes something a worker can start and what creates the work pools, the workers, and the deployments.
The second of these is the **apply layer**.

## Environments

A block names the environment it needs, such as `pypsa`.
That one name ties together the parts that make up an environment:

| Part                     | Where the name appears                                                      |
| ------------------------ | --------------------------------------------------------------------------- |
| The block                | Its `ENV` class attribute, `ENV = "pypsa"`                                   |
| The pixi environment     | `[environments]` in `playbook-library/pixi.toml`                            |
| The block image          | The `ENV_NAME` build argument of `docker/block-image.Dockerfile` and the image tag, `block-prefect-runtime:pypsa` |
| The image mapping        | An entry of `MANTA_ENV_IMAGES`, `pypsa=block-prefect-runtime:pypsa`         |

`runner.config.exec_image` is the one place that turns an environment name into an image.
`PrefectBlockRunner` passes that image with each `run-block` flow run.
This lets one docker work pool serve every environment.

Manta scales its infrastructure with the number of environments, never with the number of playbooks or users.
The number of environments changes rarely, because each one is a set of dependencies such as a modelling framework.
Playbooks, by contrast, are user content and change all the time.
With one pool for all environments, a new environment needs a new image and an entry in the mapping, but no new pool or worker.
Because the playbook worker reads the mapping when it dispatches a step, it needs the new entry too.

## Two images

One Dockerfile builds a block image in two stages.
The `bare` stage holds `playbook-library` and the dependencies of one environment, with no Prefect.
It is the environment a block author tests against.
A step runs in the second stage, `block-prefect-runtime`, which adds Prefect and `runner` on top of the first.

A block image needs Prefect because a Prefect worker never marks a flow run as completed itself.
That is the job of the Prefect engine inside the container, which reports the final state and the result.
Without Prefect, a container would run its block, exit cleanly, and leave the flow run `PENDING`.
The [`runner` README](https://github.com/manta-plan/manta/blob/main/runner/README.md#why-block-containers-hold-prefect-and-why-the-bare-image-still-exists) gives the detail.

The `runner` image, built from `docker/runner-image.Dockerfile`, runs the provisioning service and both workers.
It contains `runner` and `playbook` but no block library.

## The local stack

The local stack is Docker Compose, from `docker/compose-dev-services.yaml`.
[Architecture](architecture.md#the-running-system) draws its services and the connections between them.

The stack is its own apply layer.
The `playbooks-provision` service creates the pools and deployments.
The two workers are Compose services as well.
Compose restarts none of these three services, so a crashed service stays visible rather than restarting quietly.
The backend runs outside Compose, as a process on the host.

The block worker starts each block container through the host's Docker socket.
Those containers are siblings of the Compose services.
They join the stack's network so that they can reach the object store.
Access to the Docker socket gives control of the host's Docker, which is acceptable for a development stack only.

The backend's integration tests start the same services from `docker/compose-test-services.yaml`.
That file includes the development stack as it is, but under its own Compose project name and with random host ports.
You can then run the tests while a development stack is already running.

Whatever manages the infrastructure starts the workers, not the backend.
The backend and the workers can therefore each restart without the other noticing.

## Kubernetes

!!! warning "Planned"

    Currently Manta has no Kubernetes deployment.
    This section describes the planned production target.
    [Planned changes](planned-changes.md#kubernetes) lists the work it needs.

On Kubernetes, each block step runs as a Kubernetes Job.
The block worker runs no flow itself.
It watches its work pool and creates a fresh pod for each step from the step's image.
Kubernetes removes the pod afterwards.

```mermaid
flowchart TB
    subgraph app["Application namespace"]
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
Each step pod reaches only the Prefect API and the object store, and pulls its image from a registry.

The playbook flow stays on a process pool on Kubernetes too.
As a Kubernetes Job, a `run-playbook` flow run would be a pod idling for hours, exposed to eviction and node drains.
If that pod stopped, its run would fail while its steps carried on without a parent.
A long-lived process worker avoids this: it uses little CPU, starts a run at once, and stays up.
The steps, on the other hand, run as Kubernetes Jobs.
Each step gets its own pod, and no compute sits idle between runs.
One Prefect server serves pools of both types without any change to the flows.

The table compares the two targets:

| Aspect                              | Local stack                         | Kubernetes                                |
| ----------------------------------- | ----------------------------------- | ----------------------------------------- |
| An environment is                   | An image built on the local machine | An image pulled from a registry           |
| The block pool type                 | `docker`                            | `kubernetes`                              |
| The playbook pool type              | `process`                           | `process`                                 |
| A step runs in                      | A fresh container                   | A fresh pod, as a Job                     |
| Pools, workers, and deployments come from | `docker/` and `runner.deploy`  | Kubernetes manifests and `runner.deploy`  |
| Data passes between steps through   | The object store                    | The object store                          |
| Steps are isolated by               | Containers                          | Pods                                      |

The flows, `run_deployment`, and the backend's reads from Prefect stay the same.
Moving to Kubernetes changes the deployment target, not the architecture.

## Changing a running system

A running system can change in four ways, each with a different cost:

| Change                                    | What it currently needs                                                                                           |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| A new or changed playbook                 | Only a new `playbook-library` in the backend.                                                                   |
| A new or changed block in an environment that exists | A regenerated catalogue, a rebuilt block image, a rerun of `playbooks-provision`, and a new `playbook-library` in the backend. |
| A new environment                         | A pixi environment in `playbook-library`, a Compose service that builds its block image, a new entry in `MANTA_ENV_IMAGES`, a rerun of `playbooks-provision`, and a restart of the playbook worker. |
| A new version of an environment's dependencies | A rebuilt block image under the same tag and a rerun of `playbooks-provision`.                          |

`playbooks-provision` pins each `MANTA_ENV_IMAGES` tag to the digest of the image built under it, and gives the pinned images to the `run-playbook` deployment.
A step then runs in the exact build that provisioning pinned, which lets Manta [reuse an earlier output](run-lifecycle.md#reusing-an-earlier-output) of the same block.
So every change but a playbook needs `playbooks-provision` to rerun: until it does, steps keep running the images it pinned last.
`docker compose up` and `vm-deploy.sh` both rerun it.
No change needs a new pool or worker, because one docker pool serves every environment.
The cost that remains comes from where the block library lives.
Because it sits in this repository, a change to it also changes the backend and the images.
[Planned changes](planned-changes.md#block-libraries-outside-this-repository) describes how a block library is meant to reach a running system on its own.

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
A run started beyond that limit waits in Prefect until a slot frees up.
To keep one user from filling that queue, the backend refuses a run from a user who already has `MANTA_MAX_CONCURRENT_RUNS_PER_USER` active runs.
The blocks pool has no limit of its own.
One [memory limit and one CPU limit](orchestration.md#how-much-memory-and-cpu-a-block-may-use) apply to every block container.
A playbook runs one block at a time.
So the blocks of all runs together use at most `MANTA_MAX_CONCURRENT_PLAYBOOK_RUNS` times the memory limit.

Because a long playbook holds a slot on the playbook worker for its whole length, the limits of the playbook pool follow the number of playbooks expected at once, not the number of steps.

The compute for steps scales to zero between runs without any configuration, because containers and pods are created per step and removed afterwards.
That suits the expected load: many runs at once, such as twenty scenario variants started together, then nothing overnight.

Workers do not scale themselves, because a worker is a polling loop.
One docker or Kubernetes worker starts many steps at once.
The real bounds are the pool limit and the machine or cluster.
For a process pool, the worker replicas are the capacity.
A tool such as KEDA could scale them on the length of Prefect's queue.
Prefect Cloud offers serverless pools, which need no worker, but a self-hosted Prefect server has none.

A `docker` pool, which the local stack uses, also suits a deployment on one virtual machine.
It isolates each step in its own container, as Kubernetes does, without a cluster.

## Testing on each target

Each level of tests replaces one more part with a real one:

- The `runner` unit tests replace `run_deployment` with a stub, so they need no Prefect server and no Docker daemon.
- The `playbook` tests run playbooks in one process with `LocalBlockRunner`, on fake blocks.
- The `playbook-library` tests run each block and a whole playbook on a tiny network.
- The backend's integration tests start the Compose stack, with a real Prefect server, real Postgres, and a real object store.

The tests run on synthetic data that the test code generates, such as small PyPSA networks.
Production grid data is never used outside production.

Nothing currently tests a Kubernetes target.
What differs from the tested path is confined to the pool type, the manifests, and the Job specification.

## Security of the execution tier

The execution tier is where block code runs.
Its security depends on how the parts are placed.
The rules below matter most once Manta handles confidential data, which the [scope](../user-guide/scope.md#data-and-security) sets for a later release.

The Prefect server is internal, because it has no sign-in for end users and its UI shows every run.
It refuses any request without the shared Prefect API login, which every service that calls it holds.
A block container gets the Prefect API address and login, the object store address and credentials, and the block libraries to import.
It gets no credentials for the application database or the identity provider.
Currently every block container shares one object store credential for the whole bucket.

!!! warning "Planned"

    We plan stricter rules, which [Planned changes](planned-changes.md#kubernetes) tracks:

    - Block pods run in their own namespace, and a network policy lets them reach only the Prefect API and the object store.
    - Each pod gets credentials scoped to its own run's data, rather than to the whole bucket.
    - Each step has its own pod, which keeps one run's memory and scratch disk apart from another's.

Third-party block code runs inside this tier, so these rules are what contain it.
[Open questions](open-questions.md#the-trust-boundary-for-third-party-blocks) lists what is still to decide about it.

## Which target a change reaches

You can now judge which target a change touches.
A change to a flow or a block reaches every target.
A change to a pool type, an image, or a manifest reaches only one.
