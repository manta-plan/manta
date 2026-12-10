<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Prose rules for Manta

This file contains Manta's own prose rules.
[SKILL.md](SKILL.md) contains the shared rules, and where the two differ, this file wins.

## The reader of a page

Manta has no public release yet, so the reader of a page today is a developer who changes Manta or writes blocks and playbooks for it.
They know Python and energy modelling, and have read no other page.

A how-to guide with the tag `Modelling tool developers` has a second reader, who maintains a modelling framework or runs studies with one.
They know their own framework and workflow, and they may not use PyPSA or have installed Manta.
Describe their side of a page in the words of their own work: a script, a notebook, a Snakemake workflow, a configuration file, a set of dependencies.
On a page that is not about PyPSA, use an example that fits any framework, such as the `geometry` of a `node`, and not a PyPSA word such as `carrier`.

## Project words

| Project word | Define it at first use as | Not |
| --- | --- | --- |
| block | one unit of work in an energy model workflow | task, module, component |
| playbook | blocks chained together into something you can run | workflow, pipeline |
| step | one block, or one nested playbook, in a playbook | stage, node |
| catalogue | the description of every block: names, settings as JSON schema and dimensions | registry, manifest |
| data record | the store in which Manta keeps a project's model, scenarios, and results as layers of tables | tables, store, saved model, model file |
| configuration | the settings of one block, each with its type and its default | settings model, config |
| setting | one entry in the configuration of a block | option, parameter |

A page that prepares the reader's own workflow for Manta, such as `docs/howto/prepare-for-manta.md`, uses "step" and "block" for two different things.
A step is a part of the workflow the reader has today: a script, a rule, or a notebook cell.
A block is what the reader writes for Manta.
So the reader splits their steps into blocks, and then declares the configuration, the dimensions, and the environment of each block.
On such a page, do not write "step" for a place in a playbook or for a part of the guide.
Write "block", "that point in the playbook", or "this guide".

## Punctuation

Use the Oxford comma in every list of three or more items: "format, lint, and type-check".
This rule overrides SKILL.md and its examples.

A semicolon may join two clauses that make one contrast: "It requires you to understand your framework's data model; it doesn't require you to have installed Manta."
This rule overrides "No semicolons" in SKILL.md.
Contractions such as "doesn't" are allowed, and so is "e.g." before an example.

## Voice

- **"You" is the reader of the page**, on every kind of page.
  Address them where they act, decide or gain something: "You can stop a run after any block and inspect its result."
  On a page about how Manta serves its web app, "a user" is the person using the app, a different person from the reader, so keep "a user" there.
  Manta stays the actor for what the software does.
- **"We" states the plans and aims of the team.**
  "We plan to support data records that follow a common schema." "Our goal is to support as many modelling frameworks as the community is able to contribute."
  Manta stays the actor for what the software does.
- **A limit comes with what the reader can do today and with the plan beyond it.**
  State what Manta does "currently", then what that means for the reader, then the plan as "We plan to …" or "Our goal is …".
  Put the plan in a `note` or `warning` admonition, and link the section of `docs/explanation/planned-changes.md` or the table of stages that tracks it.
  Never write "will support".
  This rule overrides "No history and no promises on a page" in SKILL.md.
- **State what Manta does and what the reader gains, not what cannot happen.**
  "Manta runs the block in a container built from that environment. This isolation ensures that blocks with conflicting dependencies can run in the same playbook."
  Not "No other part of Manta installs a block's dependencies", and not "A block cannot read a file that an earlier block left behind".
  A sentence that tells the reader what their work does not achieve is cut: say what it prepares instead.
- **Name a thing by what it is, not by a pointer back to it.**
  "To check your conversion functions", not "To check the pair".
  "Your framework's source code", not "that code".
  State what each named function does: "`to_network` converts a data record to a PyPSA model", not "the blocks do both with two functions".

## Sentence flow

This section replaces "Vary the joiner, and the length" in SKILL.md.
It also replaces three parts of the gate there: the word counts and the paragraph-closing question in item 9, item 12 on the stress position, and the instruction to read items 1 to 12 against every line.
Read the whole page as its reader instead, and use the gate items as things to look for.

A page that was written to pass a checklist reads like it.
Every sentence takes the same safe shape.
A habit that one rule discourages then comes back in another form.
On Manta's pages, ", and" between two clauses became ", so" once the first was discouraged.

The reader should always know why a sentence follows the one before it.
Sometimes a word says it: because, so, which, when, but, for example, this.
Sometimes the order does, as when a short statement is followed by the detail that explains it.
"And" between two clauses rarely says how they relate, so reach for it last.

Let sentence length follow the content.
A sentence that states one fact can stay short.
Merge it into its neighbour only when the reader needs the two ideas together.
A sentence of three clauses held together by "which" and "and" is harder to follow than two sentences.
When one joining word, one opening or one length repeats across a page, the cause is a habit.
Rewrite a few of those sentences from scratch rather than swapping one word for another.

### Revising a page

Work one paragraph at a time, and ask what the reader needs to know first.
The general fact comes before its example, and the cause before its consequence.
The cause and the consequence are often clearer as two sentences.
Where a page lists parts as "The first is …", name the parts in the opening sentence, so each paragraph can start with its part.
Where a phrase is unclear, work out what it means from the page or the code, and write that meaning instead.

The section "Before any run" in [the run lifecycle page](../../../docs/explanation/run-lifecycle.md#before-any-run) was revised this way.
It used to open like this:

> Three things have to exist before a run can start, and none of them is on a user's request path.
>
> The first is an image for each block environment.

It now opens like this:

> A run needs three things that are in place before any user can prepare or start a run: an image for each block environment, the work pools and deployments, and the catalogue.
>
> Each block environment has its own image, which contains `playbook-library`, the environment's own dependencies, Prefect and `runner`.

The opening names all three parts.
The phrase "on a user's request path" is replaced by what it meant.
Each later paragraph starts with its part instead of "The second is".

### Models

The pandas and xarray user guides from 2021 show the mix to aim for.
This passage from the pandas getting-started tutorial (v1.3.0) leads into its code with a colon, reads the output, then says what the reader can do with it:

> The condition inside the selection brackets `titanic["Age"] > 35` checks for which rows the `Age` column has a value larger than 35:
>
> _(code block)_
>
> The output of the conditional expression […] is actually a pandas `Series` of boolean values […] with the same number of rows as the original `DataFrame`.
> Such a `Series` of boolean values can be used to filter the `DataFrame` by putting it in between the selection brackets `[]`.

No sentence in it joins two clauses with "and".

## Line breaks

In a Markdown file in the repository, write one sentence per line, with no line breaks at a fixed width, as [CONTRIBUTING.md](../../../CONTRIBUTING.md) states under Markdown files.
A sentence too long to read on one line may break after a comma or colon, so each line holds one clause.
Markup that needs its own line keeps it: a definition list has the term on one line and its `:` definition on the next.
A PR or issue body is exempt, because GitHub renders each line break.

## Words to avoid

None listed yet.

## Extra message rules

None listed yet.
