<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 666: Let a Deploy run override the settings of an instance

| ADR        | 666                                                                                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status     | Implemented in [#666](https://github.com/manta-plan/manta/pull/666), 11 December 2026                                                                   |
| Decided in | [#666](https://github.com/manta-plan/manta/pull/666), to try the limits of an instance in the stress tests of [#328](https://github.com/manta-plan/manta/issues/328) |

> [!NOTE]
> This ADR was drafted with AI assistance.

## Context

[ADR 497](0497-inject-instance-settings-from-github.md) made GitHub secrets and variables the source of an instance's settings.
The Deploy workflow reads a setting from the secrets first and the variables second.

The stress tests of [#328](https://github.com/manta-plan/manta/issues/328) deploy the same VM again and again, each time with other limits.
Examples are the memory and CPU of a container, the number of runs at once, and the guest sign-ins per hour.
With ADR 497 alone, each try needs a change to a variable in the repository's settings.
The value then stays there for every later deployment.

## Decision

The Deploy form has one optional input for each limit of an instance, and one for its number of backend workers.
An input that is filled in wins over the secret and the variable of the same name, for that deployment only.

This supersedes one part of ADR 497: the order in which a value is looked up.
An input comes first, then a secret, then a variable.
The rest of ADR 497 holds, and secrets and variables stay the place where a value is kept.

Other options were considered:

- **Change the variable in GitHub for each try.**
  It takes a change outside the deployment, and a value that was only tried stays behind.
- **Edit `/etc/manta/instance.env` on the VM.**
  It needs SSH access to the VM, and the next deployment replaces the file.

## Design

**The inputs.**
`deploy.yml` has twelve such inputs.
Eleven are limits: the memory and CPU limits of block and session containers, the runs at once on the instance and per user, the guest sign-ins per hour per client and in total, the block and playbook timeouts, and the idle time of a session.
The twelfth is the number of backend workers.
An input has the name of its setting in lower case.
It is a string, so an empty input differs from `0`, which switches a memory or CPU limit off.

**The check.**
`scripts/deploy/check-setting-inputs.sh` runs before anything is built.
It fails the deployment when a filled-in input is not a number its setting accepts.
It lists the filled-in inputs on the summary page of the run.

**The lookup.**
`scripts/deploy/render-instance-env.sh` looks each name of `instance-env.list` up among the inputs, then the secrets, then the variables.
The workflow replaces `/etc/manta/instance.env` on every deployment, so the next deployment that leaves an input empty returns to the secret, the variable or the default.

**The disk size.**
The form also has `disk_size_gb`, the boot disk size of a new VM.
It is not an instance setting, and it does not change the disk of a VM that exists.

## Consequences

Trying a value takes one deployment and no change in GitHub's settings, and the value is gone with the next deployment.
To keep a value, an administrator still sets a variable.

The settings of a running instance can differ from what GitHub's settings show.
The summary page of the Deploy run that deployed the instance lists the inputs that were filled in.

An input is visible to everyone who can read the run, so no secret has an input.

Offering a setting in the form takes an input in `deploy.yml` and its name in `check-setting-inputs.sh`, on top of its line in `instance-env.list`.
