---
# SPDX-FileCopyrightText: Manta contributors
# SPDX-License-Identifier: CC-BY-4.0
name: prose-writing
description: How prose in this project should read. Who reads it, how sentences follow from each other, the voice, the project's own words, and the few fixed rules. Use when writing or editing a Markdown page, a README, CONTRIBUTING.md, a docstring, a PR title or body, an issue, a review comment, a commit message, or an exception, warning, or log message in the code.
---

# Writing prose for Manta

This skill applies to every Markdown page, the READMEs and [CONTRIBUTING.md](../../../CONTRIBUTING.md), docstrings, PR titles and bodies, issues, comments, commit messages, and the exception, warning, and log messages in the code.
A documentation page also follows [the docs-writing skill](../docs-writing/SKILL.md), which sets the shape of each kind of page.
The form of a PR title is in [CONTRIBUTING.md](../../../CONTRIBUTING.md), under Commits.

Most of this file describes how the prose should read, not which sentences are allowed.
A page that was written to pass a checklist reads like it: every sentence takes the same safe shape.
A habit that one rule discourages comes back in another form.
Read the model passages below, write the text the way a colleague would explain it at a whiteboard, then read it back as its reader.

## The reader

A page has one of six readers.
The tag in its front matter names the reader.
The table below shows each reader and what they know already.
No reader has read another page.

| Tag | Reader | Knows already |
| --- | --- | --- |
| `Everyone` | Funders, stakeholders, project managers, and a client's technical lead | What an energy system study is, but no code |
| `App users` | Analysts and modellers who use the web app | Energy modelling, but no code |
| `Modelling tool developers` | People who maintain a modelling framework, a workflow, or a tool that a workflow uses, and want to run it in Manta | Python, their own framework, and their own workflow |
| `Data engineers` | People who work on `datarecord`, the schema, or data that goes into Manta | Tables and schemas |
| `Manta developers` | Backend and frontend developers | Web services and either Python or TypeScript |
| `Administrators` | People who deploy and run Manta or review its security | Containers, servers, and networks |

A page with no tag is for the reader of its section: an app user in the user guide and a Manta developer elsewhere.
Manta has no public release yet, so most readers of a page today change Manta or write blocks and playbooks for it.

A how-to guide with the tag `Modelling tool developers` has a second reader, who maintains a modelling framework or runs studies with one.
They know their own framework and workflow, but they may not use PyPSA or have installed Manta.
Describe their side of a page in the words of their own work: a script, a notebook, a Snakemake workflow, a configuration file, a set of dependencies.
On a page that is not about PyPSA, use an example that fits any framework, such as the `geometry` of a `node`, and not a PyPSA word such as `carrier`.

The reader of a PR or an issue is a reviewer who has not seen the conversation.
The reader of a PR title is a changelog reader with no diff.
The reader of a message in the code sees it in a terminal, with their script open and no docs at hand.

## Sentence flow

The reader should always know why a sentence follows the one before it.
Sometimes a word says it: because, so, which, when, but, for example, this.
Sometimes the order does, as when a short statement is followed by the detail that explains it.
"And" between two clauses rarely says how they relate, so reach for it last.
[Fixed rules](#fixed-rules) sets when a comma comes before "and".

Let sentence length follow the content.
A sentence that states one fact can stay short.
Merge it into its neighbour only when the reader needs the two ideas together.
A sentence of three clauses held together by "which" and "and" is harder to follow than two sentences.
When one joining word, one opening, or one length repeats across a page, the cause is a habit.
Rewrite a few of those sentences from scratch rather than swapping one word for another.
On Manta's pages, ", and" between two clauses became ", so" once the first was discouraged, then "Therefore" once the second was.

### Revising a page

Work one paragraph at a time and ask what the reader needs to know first.
The general fact comes before its example.
The cause comes before its consequence.
The cause and the consequence are often clearer as two sentences.
Where a page lists parts as "The first is …", name the parts in the opening sentence, so each paragraph can start with its part.
Where a phrase is unclear, work out what it means from the page or the code, then write that meaning instead.

The section "Before any run" in [the run lifecycle page](../../../docs/design/platform/run-lifecycle.md#before-any-run) was revised this way.
It used to open like this:

> Three things have to exist before a run can start, and none of them is on a user's request path.
>
> The first is an image for each block environment.

It now opens like this:

> A run needs three things that are in place before any user can prepare or start a run: an image for each block environment, the work pools and deployments, and the catalogue.
>
> Each block environment has its own image, which contains `playbook-library`, the environment's own dependencies, Prefect, and `runner`.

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
The explanation pages under `docs/design/` were revised to this standard, so they are the nearest examples of it in Manta's own words.

## Voice

- **"You" is the reader of the page**, on every kind of page.
  Address them where they act, decide, or gain something: "You can stop a run after any block and inspect its result."
  On a page about how Manta serves its web app, "a user" is the person using the app, a different person from the reader, so keep "a user" there.
  Manta stays the actor for what the software does.
- **"We" states the plans and aims of the team.**
  "We plan to support data records that follow a common schema." "Our goal is to support as many modelling frameworks as the community is able to contribute."
- **A limit comes with what the reader can do currently and with the plan beyond it.**
  State what Manta does "currently", then what that means for the reader, then the plan as "We plan to …" or "Our goal is …".
  Put the plan in a sentence, a `note`, or a `warning` right after the limit and link the section of `docs/roadmap/what-manta-will-become.md` or the current page that tracks it.
  Never write "will support".
- **State what Manta does and what the reader gains, not what cannot happen.**
  "Manta runs the block in a container built from that environment. This isolation ensures that blocks with conflicting dependencies can run in the same playbook."
  Not "No other part of Manta installs a block's dependencies" and not "A block cannot read a file that an earlier block left behind".
  A sentence that tells the reader what their work does not achieve is cut: say what it prepares instead.
- **Name a thing by what it is, not by a pointer back to it.**
  "To check your conversion functions", not "To check the pair".
  "Your framework's source code", not "that code".
  State what each named function does: "`to_network` converts a data record to a PyPSA model", not "the blocks do both with two functions".

## Words

- **Give the action to whoever acts.**
  Manta, a function, a tool, or the reader reads, writes, builds, refuses, raises, and returns.
  A file, an argument, a table, or a page is, has, contains, lists, sets, or requires.
  "Manta refuses a negative timeout", not "the config refuses".
- **Make the subject the thing the reader is asking about.**
  A page, a table, or a device of the text, such as a label, an entry, or a colour, is the subject only when the reader is asking about that device.
  Otherwise write the sentence about the thing itself, in the passive where the actor does not matter: "Text that describes a planned state is labelled in two ways", not "Two marks state that text describes a planned state".
  Do not coin a noun for a device of the text to give the sentence a subject.
- **A page title in a sentence is a link, not the bare subject.**
  "Each entry on [The parts of Manta](…) gives …", not "The parts of Manta names …", which reads as a plural noun until the verb.
- **Let "the" point at one thing the reader can tell apart.**
  "The home page" is clear on a page that mentions one, but ambiguous on a page that also mentions the landing page of a section: there, write "the docs home page".
- **Give a negation its own clause.**
  A negation added to the end of a sentence, as in "names a repository for each part, and no person", reads as an afterthought.
  Join it with "but" and give its reason where the reason is the point: "… but no contact person, because the governance document decides who that is."
- **Define a thing by its category first.**
  "A playbook is a set of blocks chained together into something you can run."
  Then say what it does.
- **Gloss a term at first use on a page**: the plain explanation in six words or fewer, then the term in brackets.
  "a table indexed by timestamp (a time series)".
  Link the term to the page that defines it.
- **One word, one meaning.**
  Once you call it a block, it stays a block.
  The table below sets the project's own words.
- **Prefer a plain noun to a "what" or "how" clause.**
  "For more detail on these stages", not "For what you do in each stage".
- **A number on a page is a measurement**, with what was measured and on what.
- **Name the thing instead of a metaphor** the reader has to decode.
- **Keep the subject near the start of the main clause.**
  A short phrase of time, place, or condition can come first.

### Project words

Each word in this table has the meaning given and no other.
Its last column lists the words that drift into the same meaning: write the project word instead of those.

| Project word | Define it at first use as | Not |
| --- | --- | --- |
| block | one unit of work in an energy model workflow | task, module, component |
| playbook | blocks chained together into something you can run | workflow, pipeline |
| step | one block, or one nested playbook, in a playbook | stage, node |
| catalogue | the description of every block: names, settings as JSON schema, and dimensions | registry, manifest |
| data record | where Manta keeps a project's model, scenarios, and results, as a chain of data record revisions | tables, store, saved model, model file |
| data record revision | one saved state of a data record, made by one commit; reading it gives the whole model | result layer, snapshot (in this sense), version |
| `datarecord` | the Python package that stores a data record, always in code format | datarecord, Datarecord, data record |
| configuration | the settings of one block, each with its type and its default | settings model, config |
| setting | one entry in the configuration of a block | option, parameter |

After its first use on a page, "data record revision" can be shortened to "revision".
"Layer" means only the rows that one revision stores itself, as `datarecord` uses the word.

A page that prepares the reader's own workflow for Manta, such as `docs/howto/prepare-for-manta.md`, uses "step" and "block" for two different things.
A step is a part of the workflow the reader currently has: a script, a rule, or a notebook cell.
A block is what the reader writes for Manta.
The reader splits their steps into blocks, then declares the configuration, the dimensions, and the environment of each block.
On such a page, do not write "step" for a place in a playbook or for a part of the guide.
Write "block", "that point in the playbook", or "this guide".

## Messages in the code

A message says what is wrong, where, and what to write instead.
"`timeout` is -1, which no request can wait for. Pass a number of seconds, or `None` to wait without limit." has the argument, the fault, and the rewrite, in that order.

- **Include the value the caller passed**, so they can find it in their script.
- **Say which rule the input breaks.**
  "Invalid", "illegal", "failed", or "error" on its own tells the caller nothing they can fix: "Invalid fill method. Expecting 'pad' or 'backfill'. Got 'forward'" does.
- **Change a message together with what quotes it.**
  A test that matches the message text and a page that quotes the message change in the same commit.

## Fixed rules

These are mechanical, so check each one.

- British spelling: optimisation, modelling, behaviour, licence (noun), -ise.
  Code, keys, identifiers, and quoted messages keep their own spelling, so the prose has "normalises" and a method may stay `normalize`.
- The Oxford comma in every list of three or more items: "format, lint, and type-check".
- A comma before "and" ends a list of three or more items, or closes a phrase that the sentence sets off with commas.
  Anywhere else, two parts that share a subject drop the comma: "Rai reads the log and explains the error".
  Two clauses with different subjects take the word that names how they relate, such as because, so, but, or then.
  If none of those words is true, write two sentences.
  Before finishing a page, check every ", and" against this rule, then check that no ";", ", while", or ", with" took the place of one that it removed.
- A semicolon may join two clauses that make one contrast: "It requires you to understand your framework's data model; it doesn't require you to have installed Manta."
- Contractions such as "doesn't" are allowed.
  So is "e.g." before an example.
- No em dashes (—).
- No sentence that describes the text ("this section covers", "the key point is").
  A sentence that says what a table or figure shows is fine.
- In a Markdown file in the repository, write one sentence per line, with no line breaks at a fixed width, as [CONTRIBUTING.md](../../../CONTRIBUTING.md) states under Markdown files.
  A sentence too long to read on one line may break after a comma or colon, so each line holds one clause.
  Markup that needs its own line keeps it: a definition list has the term on one line and its `:` definition on the next.
  A PR or issue body is exempt, because GitHub renders each line break.
