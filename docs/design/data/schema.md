---
tags:
  - Data engineers
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# The data schema

This page explains which schema a data record has today, where that schema is declared, and which parts of Manta depend on it.
It is for data engineers who know tables and schemas and have not read the platform pages.
It assumes you have read [The parts of Manta](../parts.md).

!!! warning "Work in progress"

    This page is an outline.
    The points below show its planned structure and content.
    The text is still to write.

## The schema of a data record today

- The schema of a data record today follows the data structure of PyPSA, the modelling framework that the blocks Manta ships are built on.
- A schema declares dimensions, the properties of each label of a dimension, and attributes, each with its dimensions, data type, and unit, as [Describe your model data as a schema](../../howto/prepare-for-manta.md#describe-your-model-data-as-a-schema) shows.
- Components are labels of the dimension `entity`, with their PyPSA type in the property `ctype`.
  Buses, carriers, and snapshots are dimensions of their own.
- Properties and attributes take PyPSA's names, such as `p_nom` and `marginal_price`.
- The section will link [The schema of a data record](../../reference/data-record/schema.md) for the full list.

!!! warning "Work in progress: diagram"

    A diagram is planned here: The schema.
    It answers which dimensions, properties, and attributes a data record has, for data engineers.

## Where the schema is declared

- Manta has no schema file of its own.
- `datarecord`'s PyPSA tool declares the schema when it converts a PyPSA network to a record, from the attributes PyPSA declares.
- `datarecord` writes the schema into the `manifest.json` file of each layer.
  A child layer inherits the schema of its parent.
- `datarecord` checks every edit against the schema and refuses an edit that does not conform, before it writes anything.

## The parts that depend on the schema

- The blocks Manta ships read a record as a PyPSA network and write their results back with `datarecord`'s PyPSA tool, so they need the record to follow PyPSA's structure.
- The views and tables of the datarecord session, such as the static values over `entity` and `connection` and the `pypsa-eur` pack of map and topology views and tables, use PyPSA and PyPSA-Eur names, as [`datarecord-session/README.md`](https://github.com/manta-plan/manta/blob/main/datarecord-session/README.md) lists.
- The chart queries of the web app name PyPSA dimensions and attributes, such as `snapshot` and `snapshot_weighting_generators`, and ask for the `pypsa-eur` pack on every registration of the kind `view`.
- The section will state what a change to the schema means for each of these parts.

## A schema less tied to one framework

!!! warning "Planned"

    This section describes work that is not built yet.
    [What Manta will become](../../roadmap/what-manta-will-become.md#the-schema-of-a-data-record) lists the work it needs.

- We plan to move to a schema that is less tied to one modelling framework.
- Others are working on such a schema.
- Manta works with them and adopts the schema when it is ready.
