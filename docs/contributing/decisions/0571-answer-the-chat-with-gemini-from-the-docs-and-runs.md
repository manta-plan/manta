<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 571: Answer the in-app chat with Claude, from the docs and the user's runs

| ADR        | 571                                                                               |
| ---------- | --------------------------------------------------------------------------------- |
| Status     | Proposed, 3 December 2026                                                         |
| Decided in | [#260](https://github.com/manta-plan/manta/issues/260)                            |

> [!NOTE]
> This ADR was drafted with AI assistance.
> The author reviews it and writes the intent and the "Decided in" row in their own words.

## Context

Users of the project page ask questions that the docs or their own runs already answer: why a run failed, what a playbook setting does, or how a stage of a study works.
To answer them in the app, Manta needs a language model, a way to find the right docs, and access to the user's runs.

Four constraints shape the choice.

- A model that guesses a run's status or a setting is worse than no chat, so the answer has to come from Manta's own data.
- The chat must show a user only their own runs.
  Nothing the browser sends can widen that.
- No conversation may end up in Manta's database or logs, because a question can hold anything.
- The app database is backed up and migrated with care, while a search index of the docs can be rebuilt from `docs/` at any time.

## Decision

The backend answers the chat through `/v1/chat`, streamed to the project drawer.
The answer comes from Claude Haiku (`claude-haiku-5-5`), called through Anthropic's OpenAI-compatible API.
The model looks things up through read-only tools that the backend runs as the signed-in user: a search of the public docs, a search of the PyPSA documentation, lookups of that user's runs, steps, and logs, and lookups of the playbooks and their settings.
The docs search uses a pgvector index in its own Postgres, separate from the app database.
The chat is off unless `CHAT_ENABLED=true`.
It runs in the dev stack only.

Other options were considered:

- **A local chat model through Ollama.**
  An earlier version of the branch did this.
  Ollama now only embeds the docs and the questions, with `bge-m3`.
  Claude writes the answers.
- **The docs index in the app database.**
  An earlier version of the branch ran the app's `postgres` on the pgvector image, with `doc_chunks` in the app database.
  Then the app database depends on an extension it does not otherwise need.
  A rebuild of the index also touches the database that holds users' projects.
- **Conversations stored on the server.**
  The server would then hold every question a user asked.
  The browser keeps the conversation instead.
- **A model call from the browser.**
  The API key would reach the browser.
  The model could not look up runs as the user.

## Design

```text
browser (project drawer)                     backend                               outside
  conversation in sessionStorage   ──POST──▶  /v1/chat  ── chat completions ──▶   Anthropic API (Claude Haiku)
  streamed reply               ◀──SSE──        │ tools, run as the user
                                               ├─ search_docs, search_pypsa_docs ──▶ vector-postgres (doc_chunks) ◀── docs-ingest
                                               │                    question embedded by Ollama (bge-m3)
                                               └─ list_my_runs, get_run_status, get_run_steps,
                                                  get_run_logs, list_playbooks,
                                                  get_config_schema ──▶ app database, Prefect, stores
```

**The conversation.**
The server keeps no conversation.
The browser keeps it in `sessionStorage`, one entry per signed-in user, for two hours after its last change.
It sends the earlier turns with each new message.
The backend accepts only `user` and `assistant` turns from the browser and builds the system message itself on every request.

**The tools.**
Every tool is read-only, takes the user from the session, and checks that the user owns the run.
A run that does not exist and a run of another user get the same answer, so a guessed ID does not show whether a run exists.
The backend redacts each tool's result before the model reads it.

**The docs index.**
`manta-ingest-docs` splits each page of `user-guide`, `installation`, `design`, `howto`, and `roadmap` into chunks by heading, embeds them, and stores them in `doc_chunks` on `vector-postgres`.
It skips a page whose hash and embedding model are unchanged, so a change of `CHAT_EMBED_MODEL` embeds every page again.
Every chunk of planned text starts with a line that says so, after its heading path: each chunk of a page with `status: planned` in its front matter, and each chunk of a section with the warning `!!! warning "Planned"` or of a subsection below it.
The system prompt tells the model to say that such a passage is planned and that Manta does not do it today.
A search merges the nearest chunks with the best full-text matches by reciprocal-rank fusion.
It also downloads the sections of one version of docs.pypsa.org that `CHAT_PYPSA_DOCS_VERSION` and `CHAT_PYPSA_DOCS_SECTIONS` name, converts each page to Markdown, and stores its chunks in the same table, told apart by their `source`.
`search_docs` reads only Manta's chunks and `search_pypsa_docs` only PyPSA's; `CHAT_PYPSA_DOCS_VERSION` defaults to `v1.4.0`, and set to empty it indexes no PyPSA pages and the model is not offered `search_pypsa_docs`.
Only public docs go into the index, never user data.

**The key.**
The Anthropic key is never written to a file.
`backend/chat.op.env` contains a 1Password reference.
`op run` sets `CHAT_API_KEY` for the one command it starts.
Without a key the chat answers `model_unavailable`.

**The limits.**
Settings in `backend/src/manta/config/chat_config.py` limit each answer: output tokens, messages, characters of history and of tool results, tool calls per answer, concurrent answers, a timeout, and a daily message limit per user.
`CHAT_ENABLED=false` makes every chat route except the status route answer `404`.

[`docker/README.md`](https://github.com/manta-plan/manta/blob/main/docker/README.md) contains the commands that start the chat stack and sync the docs index.

## Consequences

A user can ask about their runs and the docs in the app.
The answer comes from Manta's data, with the docs it used as citations.
The app database keeps its plain `postgres:17-alpine` image.
The docs index can be dropped and rebuilt without touching it.

A question, the earlier turns, and the tool results leave Manta for Anthropic's API.
Running the chat costs money per message, which the limits bound.
The dev stack gains three services (`vector-postgres`, `ollama`, and `docs-ingest`).
A developer needs the 1Password CLI to run the chat.
Another provider is a change of `CHAT_BASE_URL` and `CHAT_MODEL`, as long as it serves an OpenAI-compatible API with tool calls.

A deployed instance has no chat yet, because `docker/compose-deploy.yaml` has none of the chat services and the key has no path to a VM.
Revisit this ADR before the chat is deployed, to decide how the key reaches a VM and whether the embeddings move off Ollama.
