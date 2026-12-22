<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 766: Record how each solve grouped its inputs

| ADR        | 766 |
| ---------- | --- |
| Status     | Implemented, 15 December 2026 |
| Decided in | [PR #766](https://github.com/manta-plan/manta/pull/766#discussion_r4928929235) |

> [!NOTE]
> This ADR was drafted with AI assistance.

## Context

A solve can group buses, assets, or snapshots and distribute the results back to the original resolution.
The expanded values alone cannot tell a reader which groups the solve used.
A later step can also use those estimates even if it solves at full resolution.

## Decision

Each solve records its grouping on the result revision it writes.
The `playbook` object in the revision's metadata keeps this information separate from any `aggregation` key another datarecord writer uses.

## Design

The block writes the names of the grouping properties under `meta.playbook.aggregation`.
For example, a solve that groups buses by country and time into 730 segments records the following metadata.

```json
{"playbook": {"aggregation": {"bus": "country", "snapshot": "seg_730"}}}
```

The keys `bus`, `entity`, and `snapshot` name the dimensions the block grouped.
The block omits dimensions kept at full resolution and omits the entire aggregation object when it grouped nothing.

The backend returns the nested object with the revision metadata.
For each result, the frontend follows parent revisions back to, but excluding, the base revision.
It lists each distinct property once per dimension, in step order.
Results written before the playbook packages dropped the Manta name hold the same object under `meta.manta`, and the frontend reads that key when `meta.playbook` is missing.

## Consequences

Inspect and Analyse can flag estimates from earlier steps without reading the playbook.
Results written without this metadata cannot identify those groupings, so an absent label does not guarantee a full-resolution solve.
