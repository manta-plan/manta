<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR N: Answer questions about results with a language model whose queries the browser runs

| ADR        | N                                                                             |
| ---------- | ----------------------------------------------------------------------------- |
| Status     | Proposed, 2026-11-30                                                          |
| Decided in | the pull request that adds this ADR                                           |
| Plan       | [Plan](NNNN-answer-questions-about-results-with-a-language-model/plan.md)     |

## Context

The roadmap on [manta-plan.org](https://manta-plan.org) promises AI assistance in the MVP, and the beta launches on 15 December 2026.
An analyst spends much of a study working out why a run produced its results, and Manta gives no help with that question.
One chart rarely answers it.
The cause is usually in the model's inputs, in the changes a scenario makes, or in the settings of the run.

Five facts about Manta today shaped the decision:

- Only the browser can query a data record.
  It runs DuckDB-Wasm, and reaches the project's datarecord session over Quack with read-only access.
  The backend has no query client.
- The computed tables of the Analyse page, such as supply, prices, and costs, are SQL in the frontend, in `result-queries.ts`.
- One read of a result contains the input model, the scenario's changes, and the result attributes.
  So one query can put a cost from the inputs beside the capacity that the run built.
- The REST API already returns a run's playbook, its settings, and its steps.
- The project header has an **Ask Rai** button on every tab.
  It opens a drawer with a chat, the Rai drawer, which answers with fixed replies today.

Two constraints of the MVP were set aside for this design.
The first is the penetration test of 30 November to 4 December.
The second is hosting in the EU, which [Users and scope](../../explanation/scope.md#data-and-security) sets for deployments that Open Energy Transition runs.
[Consequences](#consequences) lists what a security and data protection review has to cover before a deployment sets a model.

## Decision

Manta answers questions about results in the Rai drawer, in place of its fixed replies.
A text-generating AI model (a large language model, or LLM) answers each question.
To answer, it calls functions that its caller runs for it (tools), and the browser runs each one with the user's own access.
The backend passes each message between the browser and the model, and runs no tool itself.

The decision has seven parts:

- The browser runs the conversation.
  It keeps the messages, runs each tool that the model calls, and returns the result, until the model answers in text.
- Each question is about one result, or about two results that it compares.
  The drawer shows them above the question field, and the frontend stores them with the question.
- The model has four tools, and none of them changes anything in Manta.
  They run SQL on one result, list the changes of a scenario, read the playbook and settings of a run, and draw a chart.
- The backend owns what the model is told, the credentials of the model endpoint, and the limits.
  It stores no message.
- An answer is text with charts.
  Each chart is a custom widget that the browser draws from the record, and the user can add it to an inspection or a report.
  The drawer also lists every query behind an answer.
- The backend reaches the model through any endpoint that follows OpenAI's Chat Completions API and supports tool calls.
  A deployment sets the endpoint's address, its key, and the name of the model.
- The **Ask Rai** button is hidden until a deployment sets a model, and the backend limits the calls per user and in total.

These options were considered and not chosen:

- A new panel on the Analyse page.
  The Rai drawer already exists, and it is open on every tab.
- One result for a whole conversation, taken from what the page shows.
  The user can change the shown result during a conversation, and the Build and Run tabs show none.
- The backend runs the tools.
  A conversation would then survive a closed tab, and the model could later start runs that take minutes.
  The backend would need a Quack client, though, and a second copy of the computed tables.
- One request with a widget's table and no tools.
  The model could then describe a chart, and could not follow a question to the inputs or the settings.
- The browser calls the model endpoint directly.
  The endpoint's key would then be in the browser.
- Tools that accept the custom widget's query only, and no SQL.
  A custom query reads one computed table, and the computed tables lack most inputs, such as a unit cost or a capacity limit.
- One provider's own API.
  A provider's API offers more than the shared format does, such as caching of the instructions.
  A client that runs Manta on its own servers needs to use a model it hosts, and the shared format reaches both.
- Conversations stored in the database.
  They add personal data and a table, and the beta can show whether users return to a conversation.

## Design

The frontend, the backend, the datarecord session, and the model endpoint take part.
The datarecord session, the runner, and the playbook packages do not change.

```mermaid
sequenceDiagram
    actor user as Analyst
    participant frontend as Frontend
    participant session as Datarecord session
    participant backend as Backend
    participant model as Model endpoint
    user->>frontend: asks a question
    loop until the model answers in text
        frontend->>backend: POST /v1/projects/{project_uuid}/ask
        backend->>backend: checks the owner, the sizes, and the limits
        backend->>model: instructions, tool definitions, and the messages
        model-->>backend: text, or tool calls
        backend-->>frontend: the model's message
        frontend->>session: runs each query over Quack
        session-->>frontend: rows
    end
    frontend-->>user: shows the answer, its charts, and its queries
```

The frontend owns the conversation and the tools.
With each request it sends the whole conversation, together with a list of the record's results and computed tables.
It runs the model's SQL through `runResultSql`, the function that the Analyse page's own widgets use.
So a query of the model can read the computed tables by name, and reads only what the user's session serves.
The frontend returns at most 200 rows of a query to the model, and stops a question after 12 calls to the backend.

Every question has the result that it is about.
The drawer takes it from the selection of the Inspect tab, with the compared result when the tab compares two.
On a tab with no selection, the drawer takes the newest result.
The user can change the result before sending the question.
The frontend stores the name and the id of each revision in the question's message.
So when the selection changes later, the earlier questions still state the results they were asked about.

The backend owns who may ask, how often, and what the model is told.
It checks that the user owns the project, and refuses a request over the size limits.
It also refuses a request that contains a `system` message, because that role is for its own instructions.
It adds the instructions and the tool definitions, calls the model endpoint, and returns the model's message unchanged.
It logs who asked and how many tokens the call used, and never a question, a query, a row, or an answer.

The model endpoint receives the instructions, the questions, the queries, and their rows.
It reaches nothing in Manta, because every tool call returns to the browser.

The values that a chart draws never come from the model.
The model names a result, a computed table, and how to group it, and the browser runs that query and draws the widget.
The model then receives the widget's table as the result of the tool call, so that its text can describe the chart.

The [plan](NNNN-answer-questions-about-results-with-a-language-model/plan.md) contains the request and the answer in full, the four tools, the limits, and the work for each team.

## Consequences

An analyst can ask why a result looks the way it does, and gets an answer whose numbers come from queries that the drawer shows.
A chart from an answer can go into a report, where it keeps the result of its question.
The frontend, the backend, and the deployment change.

The decision has costs:

- The model can be wrong in what it concludes from correct rows.
  With queries alone it can show that a cause fits the data, and cannot confirm the cause.
  The instructions tell it to keep the two apart, and the drawer shows a notice.
- A conversation ends when the user reloads the page.
  A tool that starts a run and waits for it would stop there too.
  That step needs a new decision on where the conversation runs.
- The computed tables stay in the frontend, and the tools now depend on them as the widgets do.
- A chart that the user adds to an inspection shows the result that the Inspect tab selects, as every widget of an inspection does.
  It can then differ from the chart in the answer.
- The drawer is narrow, so a chart in an answer is small until the user adds it to an inspection or a report.
- The instructions and the tool definitions are in the backend, and the tools are in the frontend.
  A test in each package checks that it has the same four tool names.
- The run's settings reach the model only when the frontend can match a result to a run.
  The example results that a project starts with have no run.
- The quality of an answer depends on the model that a deployment sets.
  The instructions are tested against one model, and the deployment page names it.
- The backend makes its first call to a paid service at a user's request.
  Every call sends the whole conversation, so a long conversation costs more for each question.
  The most a day can cost is the daily limit, multiplied by the cost of the largest request the backend accepts.

A security and data protection review has to cover these points before a deployment sets a model:

- Rows of the record, the user's questions, and the names in a project leave Manta for the model endpoint.
  The MVP has public data only.
  The privacy notice has to name the provider, and a question can contain personal data.
- The backend cannot tell a real conversation from text that a user wrote.
  So any signed-in user can put any text in front of the model, within the size and rate limits.
- Text in a record, such as the name of a generator, reaches the model and can contain instructions.
  The tools change nothing and the answer goes only to the user who asked, so the harm is a wrong answer.
  The drawer renders no link and no image from an answer, so an answer cannot send data anywhere.
- A query that the model writes can be slow, and it runs in the user's own session container.
  [#457](https://github.com/manta-plan/manta/issues/457) limits what one container can use.
- The endpoint ships after the penetration test, so the security gate in [#295](https://github.com/manta-plan/manta/issues/295) has to cover it.

### A second model client

The beta uses the client for OpenAI-compatible endpoints alone.
A client for one provider's own API is a second implementation of `ChatModel`, and changes neither the frontend nor the request.
For Claude, Anthropic's Messages API can bill the repeated part of a request at a lower price.
It can also enforce a tool's definition on every call.
Add such a client when either of these is observed on the beta instance:

- The cost rises: the provider's budget alert fires, or the daily limit has to drop below what users need.
  Every request repeats the instructions, the tool definitions, and the conversation, and the shared format gives no control over caching.
- The tool calls are brittle: more than 2% of the model's messages have a tool call that the backend counts as broken.
  A broken call names no known tool, or has arguments that are not JSON or do not fit the tool's definition.

The backend's log has the token counts and the broken calls of every request, so both conditions can be read from it.

### When to revisit

This decision holds for the MVP.
Revisit it for M4, together with [#27](https://github.com/manta-plan/manta/issues/27), [#102](https://github.com/manta-plan/manta/issues/102), and [#136](https://github.com/manta-plan/manta/issues/136).
The roadmap also names an AI chat for documentation in the MVP, and this ADR does not decide whether Rai answers such questions too.
