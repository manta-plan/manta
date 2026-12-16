<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 0732: Identify a library playbook by its file stem, with a display name and a description

| ADR        | 0732                                       |
| ---------- | -------------------------------------------|
| Status     | Implemented, 2026-12-14.                   |
| Decided in | The PR in which the design was implemented |

To have names and descriptions in the frontend app for playbooks, we need them in the playbook syntax.
Since GitHub actions already has something of this style, using `name` as a nice name and having the `description` option for actions, I decided to go down the same route.
Like GitHub actions, the playbook ID is then inferred from the playbook YAML filename.
This matches basically what we were already doing (that `name` was the filename with dashes instead of underscores).

> [!NOTE]
> The rest of this ADR was drafted with AI assistance.
> The author reviews it, writes the intent above, and completes the "Decided in" row in their own words.

## Context

The app listed the playbooks of `playbook-library` by their `name`, such as `capacity-expansion-plus-dispatch`.
That name was also the key in three places: `library_playbooks()` returned each playbook under the `name` written inside its document, the run request named the playbook by it, and `runs.playbook` stored it.
So one field was both the id and the display name.
The document had no room for a readable name or for a sentence on what the playbook does.

Two parts of Manta already identify a playbook by its file:

- A nested playbook step names its playbook by path, which the loader reads as a file.
  The `name` inside the nested document plays no part.
- `library_playbooks()` looks up a playbook's default settings in `configs/` by its filename.

## Decision

A library playbook is identified by the stem of its filename.
Its `name` is only the display name.
This follows GitHub Actions, which identifies a workflow by its file and shows its `name` in the UI.

- `capacity-expansion.yaml` has the id `capacity-expansion`.
- `name` is the required display name, such as `Long-term planning`.
- `description` is an optional sentence on what the playbook does.
  Left out, it is empty.

The two shipped files are renamed from `capacity_expansion.yaml` and `capacity_expansion_plus_dispatch.yaml` to `capacity-expansion.yaml` and `capacity-expansion-plus-dispatch.yaml`.
Their stems equal the names written inside them before this change, `capacity-expansion` and `capacity-expansion-plus-dispatch`, which is what runs already store in `runs.playbook`.
So a stored run still finds its playbook without a database migration.
A run dispatched before this change carries a playbook document without `description` in its Prefect parameters, which still parses because the field is optional.

Other options were considered:

- Keep `name` as the id and add a required `title` and `description`.
  This adds a second field for the purpose that GitHub Actions gives `name`.
  It also keeps two ways of identifying a playbook: by file for a nested step, by document for the library.
  A required `description` would also force one on every nested playbook written out in place, although the web app never shows the description of a nested playbook.
- Use the file stem as the id but keep `name` as a copy of it, checked to match.
  The check guards nothing the id does not already guarantee, while the document still has no field for a readable name.

## Design

In `playbook`, `PlaybookDoc` and `Playbook` gain `description: str = ""`.
`PlaybookDoc.name` gains `min_length=1`, so `playbook` refuses a document with an empty `name`.

`playbook_library.playbooks.library_playbooks()` keys each document by `entry.name.removesuffix(".yaml")`.
Two files in one folder cannot share a stem, so `library_playbooks()` no longer checks for two documents with the same name.
Two playbooks may now share a display name.

The backend API separates the id from the display name:

| Where                                       | Before                                         | After                                                                             |
| ------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------- |
| `GET /v1/playbooks`, each item              | `name`: the id                                 | `id`: the file stem, `name`: the display name, `description`                      |
| `GET /v1/playbooks/{playbook_id}`           | path parameter `playbook_name`, `name`: the id | path parameter `playbook_id`, `id`, `name`, `description`                         |
| `POST /v1/playbooks/{playbook_id}/validate` | path parameter `playbook_name`                 | path parameter `playbook_id`                                                      |
| `POST /v1/runs`, `playbook`                 | `name`: the id                                 | `id`: the file stem. The backend refuses a request that sends `name`, with a 422. |
| Run results, `playbook`                     | the id                                         | the file stem, unchanged in value                                                 |

The chat tool `get_config_schema` returns the playbook's id as `playbook`, with its `name` and `description`.
For an id it cannot find, it returns an error that lists each id with its name.

When the backend publishes a run's results, it labels each result reference `Run #<number> (step: <block>)`, such as `Run #4 (step: Overnight capacity expansion)`.
Its description is the playbook's `name` and the short run id, such as `Long-term planning, run 1a2b3c4d`.
The name comes from the playbook document the run was dispatched with.
The number counts the runs of the scenario the results are published under.
Wherever a list mixes scenarios, the web app puts that scenario's label in front of the result's label.

The frontend keys every playbook by `id`.
Wherever it lists or heads a run of a playbook, it shows `name`.
It shows `description` in the tooltip of the Run tab's playbook list, under the playbook select of the New run panel, and on the run page.
An empty description shows nothing.
Where the library has no playbook with a run's id, or has not loaded yet, the web app shows the stored id.

## Consequences

- Changing a playbook's display name is an edit of `name` that stored runs don't notice.
  A result reference that is already published keeps the name the run was dispatched with.
- Renaming a playbook's file changes its id, so runs stored under the old id no longer find it in the library.
- A library playbook and a nested playbook are now found the same way, by file.
- The API change breaks any client that sends `playbook.name` to `POST /v1/runs` or reads `name` as the id of a listed playbook.
- The change touches `playbook`, `playbook-library`, the backend and its API schema, the chat tool, the web app, and the docs that show a run request.
