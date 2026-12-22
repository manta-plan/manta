---
tags:
  - Data engineers
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Data records

This page explains what a data record is, why Manta keeps the data of a study in one, and what you can do with a data record without Manta.
It is for data engineers who work with tabular data.
It assumes you have read [The parts of Manta](../parts.md) and no other page about the platform.

!!! warning "Work in progress"

    This page is an outline.
    The points below show its planned structure and content.
    The text is still to write.

## What a data record is

- A data record is the store in which Manta keeps a project's model, scenarios, and results as layers of tables, as [Concepts](../../user-guide/concepts.md) defines it.
- The tables are of three kinds, each declared by the record's schema: dimensions, properties of each label of a dimension, and attributes that vary over one or more dimensions.
- Each commit to a store writes one layer, the rows it changes from its parent, and makes one revision.
  Reading a revision combines its layers from the root down.
  The layer nearer the revision wins where two set the same row.
- A revision reference is a pointer: a store URL and the uuid of one revision, sent between processes as JSON, as [Revision references](../playbooks/blocks-and-playbooks.md#revision-references) describes.
- Each store has a `store.json` file, which contains the store's label and its references: named pointers to revisions, such as a scenario.
  The reference named `base` is the root scenario of the store.

!!! warning "Work in progress: diagram"

    A diagram is planned here: The layers of a data record.
    It answers what each scenario and each block add, for data engineers.

## Why Manta keeps a study's data this way

- The input model is the first layer.
  Each scenario adds layers on top of the model, then each block in a run adds a layer with its result.
- The section will argue for layers over copies of the whole model: each revision keeps its parent, so any result traces back to the inputs and changes it came from.
- A run is reproducible from the revision it started from and the inputs and settings it was given, because no block changes a revision another block wrote.
- The section will name the alternative of one file per scenario, such as a PyPSA network file, and what it costs.

## Using `datarecord` without Manta

- [`datarecord`](https://energy-models.github.io/datarecord/) is a separate Python package under the MIT licence, with its own documentation.
  Manta pins its version in `playbook-library/pixi.toml`.
- Each layer is a folder of Parquet files and a `manifest.json` file, which any Parquet library can open, as [the record format](https://energy-models.github.io/datarecord/reference/format/) describes.
- Reading a revision with its layers combined needs `datarecord`, which runs its queries in DuckDB, as [Technology choices](../technology-choices.md#datarecord-with-duckdb) explains.
- `datarecord` converts between a data record and a PyPSA network with its PyPSA tool.
  [Prepare a PyPSA model for Manta](../../howto/prepare-pypsa-model.md) shows how.
- The section will link the `datarecord` tutorials and reference for the rest and repeat none of them.

## Where Manta stores data records and which parts use them

- Each project has its own folder in the object store, `s3://<bucket>/<project uuid>/`.
  Each data record of the project is a store in that folder.
- Today no route imports a model of the user's own.
  When the backend is set to seed example data, the example project of each new account starts with copies of a set of example stores.
- Each block reads a revision and writes its result as a new revision in the store it read from, through `datarecord`.
- The backend lists a project's stores, revisions, and references.
  It is the only part that writes `store.json`.
- The web app reads a project's data records through a datarecord session, which [How the web app reads a data record](reading.md) describes.
