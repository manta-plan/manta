<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Blocks and playbooks

This page shows how to run the blocks and playbooks Manta ships on your own machine, without Docker or the backend.
You need [pixi](https://pixi.sh) and a [clone of the repository](full-stack.md#1-clone-the-repository).
pixi installs Python, PyPSA, and the HiGHS solver into environments of its own, for macOS on Apple silicon and for Linux.

## Run the example playbook

Run these commands from the `playbook-library/` folder of your Manta clone.
The first command installs the environment it names, which takes a few minutes.

--8<-- "playbook-library/README.md:docs-setup"

The example run logs each solver call, then ends with two lines like these:

```text
Running 'capacity-expansion' on revision 73b66d48-cdda-4822-b2e8-94da05279654 of /var/folders/.../playbook-example-9pybfz6e/HRV-SVN-aggregated
Done. Final result: revision da3f0cfa-dd38-46c3-a695-554bc51653bf of /var/folders/.../playbook-example-9pybfz6e/HRV-SVN-aggregated
```

The `capacity-expansion` playbook read the `base` revision of the data record.
Each block that ran wrote its result as a new revision in the same data record.
With the default `overnight` expansion mode, only the overnight expansion step runs, so the myopic and perfect foresight steps write no revision.

## Environments

--8<-- "playbook-library/README.md:docs-environments"

## Work on the framework alone

The `playbook` framework, which defines what a block and a playbook are, uses [uv](https://docs.astral.sh/uv/getting-started/installation/) instead of pixi.
Run these commands from the `playbook/` folder of your Manta clone.

--8<-- "playbook/README.md:docs-setup"

## Next steps

- To write a block, follow [Write and run a block](../howto/write-and-run-a-block.md).
- To write a playbook, follow [Write and run a playbook](../howto/write-and-run-a-playbook.md).
  [Playbook syntax](../reference/playbook/syntax.md) describes every key.
- To run the full test suites and the linters, read [Contributing: playbook and playbook-library](../contributing/playbook.md).
