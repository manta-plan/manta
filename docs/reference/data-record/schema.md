---
tags:
  - Data engineers
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# The schema of a data record

This page lists the dimensions, properties, and attributes of the schema that a data record has today.

!!! warning "Work in progress"

    This page is a stub.
    Its content is still to write.

- The page will list each dimension of today's schema, such as `entity`, `bus`, `carrier`, and `snapshot`, with its data type.
- It will list the properties of each dimension and each attribute with its dimensions, data type, unit, and default.
- The lists will be generated from the schema that `datarecord`'s PyPSA tool declares, or checked against it, so they follow the pinned version of `datarecord`.
- Until then, the `schema` key of a layer's `manifest.json` file contains the full schema, as [the `datarecord` record format](https://energy-models.github.io/datarecord/reference/format/) describes.
  The page [The data schema](../../explanation/data/schema.md) explains where the schema comes from.
