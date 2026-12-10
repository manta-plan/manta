<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Open questions

This page lists the design questions about Manta's architecture that are not decided yet, starting with those that hold up the most other work.
Each question comes with its options and the cost of each.
Decided work that is not built yet is on [Planned changes](planned-changes.md).

## Questions that hold up other work

### Who names a record and who deletes it? {#who-owns-a-record}

A record is a store URL, a revision uuid, and an optional selection.
`playbook-library` reads and writes records through the `datarecord` package.
Nobody has decided who names a record, which project it belongs to, and when it can be deleted.
In the likely split, Manta owns a record's identity and lifetime; a block library owns how a block reads and writes one.
The contract between the two is then the URL scheme and the way credentials reach a block.
Currently, every block container gets one credential for the whole bucket.

### Should a block declare fixed resources, or resources relative to its data? {#resource-requirements}

A block is to declare the resources it needs, as [Planned changes](planned-changes.md#resource-requirements) states.
A fixed declaration, such as 8 CPUs and 32 GiB, is simple to build.
A declaration relative to the data, such as memory per snapshot and per bus, gives each run what it needs but costs considerably more work.
The choice is therefore between starting with the fixed form and waiting for the relative one.

### How far can Manta trust a third-party block? {#the-trust-boundary-for-third-party-blocks}

A block author supplies Python code with any dependencies, packaged as an image.
Manta runs that image on its own infrastructure.
Later, that infrastructure also holds confidential client data.
The design currently answers none of these questions:

- Who may publish a block: only Open Energy Transition, or also a client on its own deployment?
- What may a step reach?
  The planned network policy allows the Prefect API and the object store only, with no internet and no application database.
- Which records may a step read?
  Credentials scoped to one run would limit what a careless or hostile block can reach.
- How does Manta know an image is safe?
  Signing, provenance, and scanning are candidates.
  Someone also has to answer for a vulnerable dependency.
- Does the web app show the user that a block comes from a third party?

These questions feed the threat model before the MVP.
They matter little while Manta uses public data and curated blocks.
But because they shape the architecture more than any other security question, answering them late costs the most.

## Design questions

### Should Manta store a run's final record, and what writes it? {#storing-a-runs-final-record}

Run state and logs stay in Prefect.
The one exception is the example run, whose row in Manta's database holds a snapshot of them.
A finished run also produces a record, which is arguably part of the user's work rather than a detail of the run.
Prefect's retention eventually removes the flow run that knows about the record, but the user expects the result to stay.

One proposal is to store the final record on the `runs` row when the run ends.
Manta would still read state and logs from Prefect.
Storing the record would be a narrow exception to keeping run state out of Manta's database.
It is justified because a record points at lasting data rather than describing the run.
Because nothing in Manta watches a run end, something has to write the record.
Three options exist: the first read after the run ends, a Prefect automation that calls Manta, or a periodic job that reconciles runs.

### Should a saved playbook pin the catalogue it was written against? {#catalogue-versions-and-pinned-playbooks}

A saved playbook could pin its catalogue version, or always use the latest catalogue.

Pinning means a playbook written a year ago still checks and runs against the blocks it was written for.
It needs old catalogues and old block images kept alive.
Users also eventually need a way to move a playbook to newer blocks.
Always using the latest catalogue is simpler.
But a block that changes its settings then breaks saved playbooks, without their owners changing anything.

Reproducible analysis is a goal of milestone M4, which argues for pinning.
The question needs deciding before Manta stores playbooks, because the answer decides what a stored playbook contains.

### How do the playbooks Manta ships relate to the playbooks users write? {#where-playbooks-come-from}

`playbook-library` ships playbooks as YAML files.
Manta is also to store playbooks that users write.
The roadmap moves from a simple set of ready-made playbooks to playbooks that users define.
Manta could import the shipped playbooks as starting points.
Or it could keep them apart from the ones users write and version them elsewhere.

### Should a run get the catalogue by reference rather than as a whole? {#passing-the-catalogue-by-reference}

Currently, the backend passes the whole catalogue to each `run-playbook` flow run as a JSON string.
This makes each run self-contained, so the catalogue that checked a playbook is the one that dispatches it.
But Prefect stores the parameters of every flow run in its database and shows them in its UI.
Each run therefore stores another full copy of the catalogue, which grows with every new block.

The alternative is to pass a catalogue version and the catalogue's address in the object store.
The playbook worker would then fetch the catalogue and cache it by version.
The object store suits this because every worker already reaches it, whereas no worker calls the backend.

Building the catalogue into the `runner` image is the option to avoid.
The backend could then check a playbook against one catalogue while the worker dispatches against an older one.

### How does a step get the image for its blocks? {#choosing-a-blocks-image-for-each-run}

Currently, `MANTA_ENV_IMAGES` maps each environment to an image that contains a whole block library, built when the stack starts.
A third party who adds a modelling framework therefore needs a change to Manta's repository and a rebuild of its images.

One option is to resolve each step's environment when it runs.
A step's container would fetch exactly the blocks its playbook names, from whichever library publishes them.
`MantaBlock.MANIFEST`, `EnvironmentSpec.manifest`, and `EnvironmentSpec.image` exist for this, but nothing currently uses them.
This option needs a way to fetch a library and a cached environment underneath, because installing a solver stack takes minutes.

Once every environment is an image, `MANIFEST` could be dropped, or read as where to build the image from.
Either way, `runner.config.exec_image` is the one place where an environment name becomes an image, so the option changes only that function and adds a way to fetch a library.

### Should a run resume from its last finished step? {#resuming-a-run}

If the playbook worker stops during a run, the run ends as crashed and the step it was waiting for is cancelled.
Running the playbook flow on a long-lived process worker makes that rare, not impossible.
Resuming is substantial work, but it may pay off for capacity expansion playbooks that run for hours.

### How do tenants share the block pool? {#sharing-pools-between-tenants}

Every run in a deployment shares one block pool.
On a hosted service, a large run of one tenant could then hold back the runs of another.
The options are a pool per tenant, a concurrency limit per tenant within a shared pool, or work queues with priorities.
Prefect supports concurrency limits and prioritised work queues within one pool, which is likely enough and far simpler than many pools.
Because the MVP's guest access already limits the size and number of runs, none of this is needed until the first release for confidential data.

## Smaller questions

### Can a condition ever read data? {#conditions-on-data}

An `if` condition can refer only to inputs, never to the data.
That restriction makes a playbook checkable before it runs.
It also rules out a step such as "run only if the network has more than 100 buses".
If the restriction cannot stay for good, something has to replace it without losing the checks before a run.
Nothing currently needs a condition on data.

### How does Manta report a run that waits for a worker? {#a-queue-with-no-worker}

A flow run queued to a pool with no worker waits as `PENDING` with no end.
Nothing reports it.
One option is a Prefect automation on a late run.
Another is for Manta to report, on the run endpoint, how long a run has waited.
The user also needs to be told something, but what to tell them is not decided.

### What carries metrics and traces beyond Prefect? {#observability-beyond-prefect}

Prefect covers the state and logs of runs.
It does not cover the backend, the databases, or the workers as processes.
A second question is how one run's id ties together the backend's log, Prefect's log, and the audit records the security policy asks for.

## When a change answers a question

You can now tell when a change you make answers one of these questions.
A change that answers a question here moves it into the code and onto the page that explains that part.
