---
tags:
  - Everyone
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# AI in Manta

Manta is built for AI: your favorite LLM models can be integrated to accelerate every stage of an energy system study.
With AI you can describe a scenario in a sentence, ask why a run stopped, or ask for a chart.
An assistant then does work that would take an analyst hours.

Manta is designed so that you can check everything the assistant does.
It acts only through the actions that you can take yourself.
It never changes anything by itself: each change that it proposes waits for your approval.
Every number comes from a run that you can reproduce and audit.
So an organisation in a security-critical sector, such as a grid operator, a utility, or a ministry, can use AI in a study that has to pass a review.

This page describes what the assistant does today, the work we plan for it, and the design that both rest on.

## What you can do today

The web app has an assistant called Rai, which answers questions in a panel beside your project.
You can ask Rai two kinds of question:

- A question about Manta, such as "What is a playbook?" or "How do I start a run?".
  Rai searches the documentation and lists the pages and sections that its answer draws on.
- A question about your own runs, such as "Why did my last run fail?" or "What can I set in this playbook?".
  Rai looks up your runs, the status, the steps, and the log of a run, or the settings of a playbook, and explains them in plain language.

An answer that needed a lookup lists each lookup that Rai made.
When an administrator has turned it on, Rai can also propose a run or a dashboard that you ask for.
A card in the chat shows the proposal, and nothing changes until you review and accept it.
[What we plan](#what-we-plan) describes the other changes that we plan for Rai to propose.

Rai currently uses Gemini, a language model from Google.
However, Rai is built with a flexible API that allows integrating Manta with other language models, including local ones.
The administrator can pick the model, as [Any model provider](#any-model-provider) describes.

## What we plan

!!! warning "Planned"

    This section describes how AI in Manta is meant to work, not how it works today, except for the MCP server under [With your own AI tools](#with-your-own-ai-tools).
    [Issue #102](https://github.com/manta-plan/manta/issues/102) tracks the work in the milestone [M4: Feature Parity](https://github.com/manta-plan/manta/milestone/2).

Our goal is an assistant that can take any action in Manta that you can take.
AI will be used to accelerate your work, not to substitute the tried and tested energy modelling frameworks under the hood of Manta.
We plan two ways to use it: Rai in the web app, or the AI assistant that you already use.

### In the web app

We plan for Rai to work with you at every stage of a study.
The table below shows a request you could make at each stage and what Rai does with it.

| Stage | You ask | Rai's part |
| --- | --- | --- |
| Model | "What happens if gas prices double in 2030?" "Add a scenario with no new nuclear." | Rai drafts the scenario, then you review each changed value before you save it. |
| Model | "Set the capacity of Hornsea 2 to 1.5 GW." "Raise all battery costs by 10%." | Rai proposes the edits to the model. You see them in the web app as you see your own. |
| Run | "Run this at hourly resolution for 2030 and 2040 with a CO₂ cap." | Rai picks the playbook and fills in its settings. Manta checks them, then you start the runs. |
| Run | "Why is this run slow?" "What went wrong?" | Rai reads the log, explains the error in plain language, and proposes a fix and a second run. |
| Analyse | "Summarise this run." "Is there any load shedding?" "Why isn't wind fully used?" | Rai queries the results and shows the queries behind each number in its answer. |
| Analyse | "Plot curtailment by region, month by month." | Rai builds the chart or the table, then you add it to a dashboard or a report. |
| Report | "Draft a report on these three scenarios." | Rai writes a first draft from your results, with the charts in it, for you to edit. |

Each of these arrives with the feature that it builds on.
For example, drafting a scenario builds on the work on scenarios ([#363](https://github.com/manta-plan/manta/issues/363)), editing a model on the model editor ([#11](https://github.com/manta-plan/manta/issues/11)), a set of runs on batches of scenarios ([#3](https://github.com/manta-plan/manta/issues/3)), and a second run on running a finished run again ([#742](https://github.com/manta-plan/manta/issues/742)).

### With your own AI tools

Many organisations have already chosen an AI assistant.
Many modellers already work with an AI coding tool.
We plan for both to work with Manta directly.

Manta has a server for the Model Context Protocol (MCP), the open standard through which an AI assistant uses the tools of other software.
An administrator can turn it on for an instance.
You then [connect your own assistant](../howto/connect-your-ai-assistant.md) with an access token that you create.
It reads what Rai reads, and can propose changes when you allow it for that token.
We plan for you to sign in through Keycloak instead.
Your assistant gets the same tools as Rai, under the same rules, and can combine Manta with your other sources, such as your organisation's own data and documents.

Manta also keeps models, playbooks, and blocks in open formats, so an AI coding tool can read and write them.
With such a tool you can:

- Build a Manta model from data.
  The tool turns a spreadsheet of plants, a published dataset, or a model from another framework into a data record that Manta can open.
- Write a playbook of your own.
  The tool chains the blocks that your study needs, then Manta checks the playbook before any block runs.
- Create a new block.
  The tool adds a step of your own before or after the optimisation, such as a custom demand profile or a new metric.

Part of this works today.
A playbook and a block are files that a coding tool can edit.
[Prepare a PyPSA model for Manta](../howto/prepare-pypsa-model.md) and [Prepare a modelling framework or workflow for Manta](../howto/prepare-for-manta.md) describe the steps.
Currently you cannot upload a model through the web app.
We plan to let you upload a model of your own ([#97](https://github.com/manta-plan/manta/issues/97)) in M4 and to let you arrange blocks into playbooks of your own ([#18](https://github.com/manta-plan/manta/issues/18)) in M5.

## What makes this possible

The parts of Manta's design that make a study reproducible are the same parts that let an assistant work on a study safely.
The diagram below shows how an assistant reaches Manta and what stands between the assistant and a project's data.

![You can reach Manta's AI tools in two ways: through Rai, the assistant in the web app, or through your own AI assistant or coding agent, which connects through an MCP server that is planned and not built. Rai uses a language model, which is Gemini by default, or the model your organisation picks. Rai and the MCP server use one set of tools. The tools that look up docs, runs, logs, and playbook settings are built. The tools that propose and change scenarios, runs, charts, and reports, after you approve, are planned. Every tool goes to the backend, which runs it as the signed-in user. The backend reaches the docs index, the runs and logs, the playbooks and the catalogue, and the data record, which holds models, scenarios, and results.](../static/diagrams/ai-tools.drawio.svg){ .diagram }

### The model proposes, but Manta computes

A language model never computes a result in Manta.
It proposes a scenario, the settings of a run, or a query.
The same blocks and the same solver then produce the numbers as in any other run.
So an answer does not depend on what a language model remembers or guesses about your system.

Manta checks a run before it starts: the settings of each block against the description of that block and the data that each step passes to the next.
A run that an assistant proposed passes the same checks as a run that you set up by hand.

### Your permissions and your approval

Every tool runs as the signed-in user.
Today that means Rai reads only your own runs.
Manta also filters storage addresses and text that looks like a password or a key out of the result of each lookup of a run or a playbook before the language model reads it.
A tool that changes something only proposes the change, and Manta makes it once you accept it in the web app.
Today these are the tools that start a run and build a dashboard, on an instance that has them turned on.
The web app already shows each change of a scenario with its value before and after, so a change that an assistant proposes is reviewed in the same view as your own.

### One interface for each part

Projects, data records, playbooks, runs, and dashboards each have an interface of their own in Manta's API.
A tool for an assistant is a thin layer over one of those interfaces, so a new feature of Manta can become a new tool without a second implementation.
A program can use the same API today, as [Run a playbook through the REST API](../howto/run-a-playbook-through-the-rest-api.md) shows.

### Open formats

A playbook is a text file in YAML.
The settings of each block are described in JSON Schema.
A [data record](../design/data/data-records.md) stores a model, its scenarios, and its results as layers of tables in Parquet, with a description of each layer in JSON.
All of these are open formats that people, version control, and AI tools can read without Manta.

### A study that you can reproduce and audit

Manta records the playbook, the settings, and the data record that each run started from.
Each step of a run saves its result as a new layer of the data record.
You can therefore trace a number in a report back to the run, the scenario, and the model behind it, whether a person or an assistant set up the run.
We plan to add a record of every action in Manta, with the user who took it and the tool that an assistant used ([#88](https://github.com/manta-plan/manta/issues/88)), and access to a project by role ([#125](https://github.com/manta-plan/manta/issues/125)).
[What Manta will become](what-manta-will-become.md#sign-in-roles-and-audit-records) describes both.

### Any model provider

Manta works with any language model that is served through the widely used OpenAI-compatible interface and supports tool calls.
That includes a model that your organisation hosts on its own servers.
The documentation search uses a second model, which turns text into vectors (an embedding model), and the administrator picks its provider in the same way.

Manta stores no conversation and writes none to its logs.
Your browser keeps the conversation in its tab for up to two hours after the last message and removes it when you sign out.
Each question goes to the model provider that the administrator picked, with the earlier messages and the results of the lookups.
Each search of the documentation goes to the provider of the embedding model.

An organisation that cannot send a study's data to an outside provider can therefore point Manta at models inside its own network, or switch the assistant off.

## What this means for you

The table below shows what each kind of reader gains, today and with the planned work.

| Reader | Today | With the planned work |
| --- | --- | --- |
| Analysts and modellers | You ask Rai about Manta and about your runs. You get an explanation of a failed run from its log. | You describe a scenario, a run, or a chart in a sentence. Then you review what Rai prepared. |
| Modelling tool developers | You write blocks and playbooks with your own AI coding tool, because both are files in open formats. | Your coding tool reads the catalogue, checks a playbook, starts a run, and reads its log through the MCP server. |
| Data engineers | You convert data to a data record with your own tools, because a data record is Parquet and JSON. | An assistant checks a model that you upload against the schema and explains each mismatch. |
| Manta developers | You add a tool for Rai as a typed function over a service of the backend. | One set of tools serves Rai and the MCP server, so you write each tool once. |
| Administrators and security reviewers | You pick the model provider and can switch the assistant off. Manta limits each user's messages in a day. | You see every action of an assistant in the audit records, under the role of its user. |
| Funders and decision makers | The studies you rely on stay reproducible, because no language model computes a result. | Analysts answer a follow-up question in minutes, with the run behind each answer on record. |

You can now tell the uses of AI that are in Manta today from the planned ones and judge how an answer from Manta's assistant can be checked.
