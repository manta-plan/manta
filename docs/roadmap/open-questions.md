---
tags:
  - Everyone
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Open questions

This page lists the design questions about Manta that are not decided yet, starting with those that hold up the most other work.
Each question comes with its options and the cost of each.
It is for everyone who wants to weigh in on Manta's design.
Most of its questions assume you have read the pages they link.
Decided work that is not built yet is on [What Manta will become](what-manta-will-become.md).
A question about how the team builds something inside Manta is an [issue on GitHub](https://github.com/manta-plan/manta/issues) and is not on this page.

## Questions that hold up other work

### How should a block declare resources relative to its data? {#resource-requirements}

A block is to declare the resources it needs, as [What Manta will become](what-manta-will-become.md#resource-requirements) states.
The first form is decided: the author of a block declares a fixed default, such as 8 CPUs and 32 GiB, which a user can override in the web app.

A declaration relative to the data, such as memory per snapshot and per bus, gives each run what it needs but costs more work.
Our goal beyond the fixed default is for a block author to declare resources that way.
The form of such a declaration is open.

### How far can Manta trust a third-party block? {#the-trust-boundary-for-third-party-blocks}

A block author supplies Python code with any dependencies, packaged as an image.
Manta runs that image on its own infrastructure.
Later, that infrastructure also holds confidential client data.

Who may publish a block is decided for the first milestones:

- In the MVP, the Manta team writes every block.
  Every block is in Manta's repository, so each block passes the project's code review.
- We expect the same in milestone M4.
  `playbook-library` is likely to move to a repository of its own, which the community owns as it owns Manta.
  A contributed block then passes peer review and security checks in that repository.
- We plan for an organisation that deploys Manta on its own servers to add its blocks to a fork of `playbook-library`, or to register a playbook library of its own with its deployment.
  The security checks of those blocks are then the responsibility of that organisation, or of a provider that deploys and secures Manta for it.
- In milestone M5, we plan to investigate a marketplace of blocks and playbooks, with a structure for governance, security, and maintenance.

Two rules are already planned for Kubernetes, as [Security of the execution tier](../explanation/deployment/trust-boundaries.md#security-of-the-execution-tier) describes:

- A network policy lets a step reach the Prefect API and the object store only, with no internet and no application database.
- The credentials of a step cover the data of its own run only, which limits what a careless or hostile block can reach.

These questions are open:

- How does Manta know an image is safe?
  Signing, provenance, and scanning are candidates.
  Someone also has to answer for a vulnerable dependency.
- Does the web app show the user that a block comes from a third party?
- Who governs a marketplace of blocks and playbooks?
  Who maintains a block after its author leaves?

These questions matter little while Manta uses public data and blocks that the team reviews.
But the answers shape the architecture, so a late answer costs more to build.
[Trust boundaries](../explanation/deployment/trust-boundaries.md) describes whose code runs where today.

## Design questions

### Should a saved playbook pin the catalogue it was written against? {#catalogue-versions-and-pinned-playbooks}

A saved playbook could pin its catalogue version, or always use the latest catalogue.

Pinning means a playbook written a year ago still checks and runs against the blocks it was written for.
It needs old catalogues and old block images kept alive.
Users also eventually need a way to move a playbook to newer blocks.
Always using the latest catalogue is simpler.
But a block that changes its settings then breaks saved playbooks, without their owners changing anything.

The question does not arise today.
The playbooks and the blocks are in one repository.
Its tests run them together, so a block cannot change without the playbooks that use it.
[Technology choices](../explanation/technology-choices.md#one-repository-for-all-packages) gives this as one reason for the single repository.
The question arises when `playbook-library` moves to a repository of its own and when users write or upload playbooks in the web app.

Reproducible analysis is a goal of milestone M4, which argues for pinning.
The question needs deciding before Manta stores playbooks, because the answer decides what a stored playbook contains.

### How do the playbooks Manta ships relate to the playbooks users write? {#where-playbooks-come-from}

`playbook-library` ships playbooks as YAML files.
Manta is also to store playbooks that users write.
The roadmap moves from a simple set of ready-made playbooks to playbooks that users define.
Manta could import the shipped playbooks as starting points.
Or it could keep them apart from the ones users write and version them elsewhere.

### How does a step get the image for its blocks? {#choosing-a-blocks-image-for-each-run}

Currently, `MANTA_ENV_IMAGES` maps each environment to an image that contains a whole playbook library.
The local stack builds that image when it starts, but the hosted instance pulls it from a registry.
A third party who adds a modelling framework therefore needs a change to Manta's repository and a rebuild of its images.
We plan for each playbook library to build and publish an image of its own, as [What Manta will become](what-manta-will-become.md#playbook-libraries-outside-this-repository) states.
How Manta then chooses the image for a step is open.

One option is to resolve each step's environment when it runs.
A step's container would fetch only the blocks its playbook names, from whichever library publishes them.
`MantaBlock.MANIFEST`, `EnvironmentSpec.manifest`, and `EnvironmentSpec.image` exist for this, but no part of Manta currently chooses an image from them.
This option needs a way to fetch a library and a cached environment underneath, because installing a solver stack takes minutes.

Once every environment is an image, `MANIFEST` could be dropped, or read as where to build the image from.
Either way, `runner.config.exec_image` is the one function that turns an environment name into an image, so the option changes only that function and adds a way to fetch a library.

### Can a condition ever read data? {#conditions-on-data}

An `if` condition can refer only to the inputs of a playbook, never to the data.
That restriction lets Manta check a playbook before it runs, because the input values alone set which steps run.
It also rules out a step such as "run only if the network has more than 100 buses".
If the restriction cannot stay for good, something has to replace it without losing the checks before a run.
No playbook in `playbook-library` currently needs a condition on data.

## When a change answers a question

You can now tell when a change you make answers one of these questions.
A change that answers a question here moves it into the code and onto the page that explains that part.
