<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 457: Limit the memory and CPU of each container, and not the number of sessions

| ADR        | 457                                                                                                                                                                                                                                                                                                  |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status     | Implemented in [#666](https://github.com/manta-plan/manta/pull/666), 11 December 2026                                                                                                                                                                                                                |
| Decided in | [#457](https://github.com/manta-plan/manta/issues/457) and [its first comment](https://github.com/manta-plan/manta/issues/457#issuecomment-7277231383). The solver threads were decided in the [review of #666](https://github.com/manta-plan/manta/pull/666#discussion_r4862045750).                |

> [!NOTE]
> This ADR was drafted with AI assistance.

## Context

On a deployed instance, every step of a run is a block container, and every user and project has a datarecord session container.
All of them run on one VM, next to the database and the other services.
No container had a limit, so one block or one session could take the memory and the cores that the others need.
When the machine runs out of memory, Linux kills a process of its own choice, which can be another user's block or the database.

[#457](https://github.com/manta-plan/manta/issues/457) asked for two things: CPU and memory limits on the session containers, and a cap on the running sessions, in total and per user.
The stress tests of [#328](https://github.com/manta-plan/manta/issues/328) gave the numbers.

## Decision

1. One memory limit and one CPU limit apply to every block container, and another pair to every session container.
   An administrator sets them per instance, and `0` is no limit.
   `backend/.env` has values for a VM with 4 virtual cores, scaled down from the stress tests on a VM with 48.
2. Under a CPU limit on the blocks, the backend sets the solver threads of every step, and a run cannot change them.
3. The number of sessions has no cap.
   A session belongs to one user and one project, so the number of sessions follows from the users and the projects they have open.
   The guest sign-in limits bound the guests, and the backend stops a session after 10 minutes without use.

Other options were considered:

- **A cap on the running sessions, in total and per user.**
  A user over the cap could sign in to an app whose data they cannot open.
- **Let the block read the CPU limit of its container.**
  The playbook library then depends on where Linux keeps that limit, which is not its concern.
  The first version of #666 did this, and its review replaced it.

## Design

**Blocks.**
`MANTA_BLOCK_MEMORY_LIMIT_MB` and `MANTA_BLOCK_CPU_LIMIT` are the limits of a block container.
`python -m runner.deploy` sets them on the blocks pool in Prefect, and the block worker starts each container with them.
Linux kills a block that goes over its memory limit, and the run page shows the step as crashed with the likely cause.
A block at its CPU limit runs slower.

**Solver threads.**
A container under a CPU limit still sees every core of the machine, so a solver would start more threads than can run.
The backend reads the same `MANTA_BLOCK_CPU_LIMIT` and writes its whole CPUs, and at least one, into the `with` of each step that has the solver option `threads`.
It does so in the playbook detail that the run form shows and again when a run starts.
The run form shows the value greyed out.
`python -m runner.deploy` also sets `OMP_NUM_THREADS` in the container, for the numerical libraries.

**Sessions.**
`DATARECORD_SESSION_MEMORY_LIMIT_MB` and `DATARECORD_SESSION_CPU_LIMIT` are the limits of a session container, and the backend sets them when it starts one.
DuckDB reads both from its container: it moves data to temporary files to stay under the memory limit, and starts one thread per CPU.
Linux kills a session that goes over its memory limit all the same, and the backend starts it again when it is next used.

**How the limits reach an instance.**
The four settings are instance settings ([ADR 497](0497-inject-instance-settings-from-github.md)), and the Deploy form has an input for each ([ADR 666](0666-let-a-deploy-run-override-the-settings-of-an-instance.md)).
For what a block or a session does at each limit, see [How much memory and CPU a block may use](../../explanation/platform/orchestration.md#how-much-memory-and-cpu-a-block-may-use).

## Consequences

One container can no longer take the machine from the others.
The measurements below are from a VM with 48 virtual cores and 365 GiB of memory.

- With a session limit of 1,536 MiB, a session used 0.36 GiB where it used 1.1 GiB before.
  No session was killed, and queries took as long as before.
- With one CPU per block and 100 active users, a browse action took a median of 0.7 seconds where it took 1.5 seconds before.
  The runs took as long as before under load, and a run alone took 290 seconds where it took 200 seconds before.

A block that needs more memory than the limit fails its run, so the limit has to be above the need of the largest model.

Nothing caps the number of sessions, and three things keep it down.
The guest sign-in limits bound the guests, but not the registered users.
The backend stops a session after 10 minutes without use.
The Docker network has addresses for about 2,000 containers.
The memory for sessions therefore has to be planned from the users the instance expects and the projects each of them has open.

A playbook that sets `threads` through an expression fails under a CPU limit, and no library playbook does that.

The decision holds for the MVP, where every model is one that Manta provides.
It is to be revisited when users can bring data of their own, because a session's memory then depends on the user.
