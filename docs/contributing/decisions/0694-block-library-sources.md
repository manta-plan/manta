<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 0694: Choose block libraries in the backend and run each block by its locator

| ADR        | 0694                                                                                                                              |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Status     | Implemented, 2026-12-21.                                                                                                             |
| Decided in | [PR #694](https://github.com/manta-plan/manta/pull/694), for [issue #268](https://github.com/manta-plan/manta/issues/268)        |

Blocks and playbooks will inevitably come from sources outside the core Manta monorepo.
We benefit from allowing for this already now because we can use it to keep tests atomic.
This ADR specifies an approach to allow ad-hoc addition of blocks and playbooks beyond what is defined in the playbook library package.

> [!NOTE]
> The rest of this ADR was drafted with AI assistance.
> The author reviews it, writes the intent above, and names any options that were considered under "Decision".

## Context

Before this decision, the backend and the block containers each found blocks in their own way.
The backend depended on `playbook-library` and imported `playbook_library` to read its catalogue and its playbooks.
A block container imported every module that `MANTA_BLOCK_SOURCES` named, which registered each block class under its name, then looked the block up by that name.
So the backend could offer only the blocks of `playbook-library`, and a container ran whichever class had registered under the name, whatever the catalogue of the run described.

## Decision

`MANTA_BLOCK_SOURCES` is read by the backend, which takes it as the list of block libraries whose blocks and playbooks it offers.
The backend reads each library's catalogue and playbooks as files, without importing the library.
A `run-block` flow run imports only the `module:Class` that the run's catalogue gives for its block, which this ADR calls the block's locator.

No other options were considered in earnest.
This is ripe for being superseded by a future ADR.

## Design

```text
Backend, at start-up
   |  MANTA_BLOCK_SOURCES = "playbook_library,other_library"
   |  for each library: find its package folder without running its code
   |                    read catalogue.json and playbooks/*.yaml
   |  merge the catalogues; refuse a block name two libraries describe differently
   v
Backend, when a run starts
   |  run-playbook parameters: the playbook document and the merged catalogue
   v
Runner, run-playbook flow
   |  for each step: the block's name and locator (module:Class) from that catalogue
   v
Runner, run-block flow in the block's image
   |  import the module of the locator, take the class it names, check its settings schema
   v
   the block runs on its input record
```

1. `block_libraries()` in `backend/src/manta/config/block_library_config.py` splits `MANTA_BLOCK_SOURCES` on commas and refuses an empty list (`NoBlockLibraryError`).
   `block_catalogue()` and `block_playbooks()` read the libraries once per process.
2. `library_folder()` in `playbook.blocks.registry` finds a library's folder from its package name.
   For a dotted name, such as `vendor.blocks`, it looks up each part in its parent's folders, so no parent package's `__init__` runs.
3. `merge_catalogues()` accepts a block name in more than one library only if every library describes it identically.
   `known_playbooks()` refuses two libraries that ship a playbook with the same file stem, because the stem is the playbook's id ([ADR 732](0732-identify-a-library-playbook-by-its-file-stem.md)).
4. `run_block` in `runner/src/runner/flows.py` takes `locator` as a parameter and calls `import_block(locator)`, which resolves a nested class such as `Outer.Inner` one part at a time.
   `job_environment()` no longer passes `MANTA_BLOCK_SOURCES` to a block container.
5. The cache key of a block step includes the locator ([ADR 705](0705-reuse-the-output-of-a-block-step-that-ran-before.md)), so a step reuses an output only when the same class computed it.

## Consequences

- A backend can offer blocks and playbooks from any installed library that ships a `catalogue.json`, such as a library of test blocks, without changing `playbook-library`.
- The backend runs no library code to read a catalogue, so it needs no modelling dependencies.
  It still needs each library installed, because it finds the files through the installed package.
- A block container runs exactly the class that the run's catalogue names, so a catalogue and an image that disagree fail with `BlockUnavailableError` or `StaleCatalogueError` instead of running another class.
- The block image is still built from `playbook-library` alone, so a block from another library can be listed and planned but not run until its environment has an image.
  [What Manta will become](../../roadmap/what-manta-will-become.md#playbook-libraries-outside-this-repository) tracks libraries outside this repository.
- Changing `MANTA_BLOCK_SOURCES` needs a restart of the backend, because it reads the libraries once per process.
