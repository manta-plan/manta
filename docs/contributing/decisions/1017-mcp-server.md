<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 1017: Serve Rai's tools to outside assistants through MCP

| ADR        | 1017                                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------- |
| Status     | Proposed, 29 December 2026                                                                                                |
| Decided in | _To be filled in by the author: the comment on [#1017](https://github.com/manta-plan/manta/issues/1017) or the meeting._ |

> [!NOTE]
> This ADR was drafted with AI assistance.
> The author reviews it and writes the "Decided in" row in their own words.

## Context

Users want to connect the AI assistant they already use to Manta ([#1017](https://github.com/manta-plan/manta/issues/1017), part of [#102](https://github.com/manta-plan/manta/issues/102)).
The Model Context Protocol (MCP) is the open standard for this.

Three facts shape the decision:

- **The tools exist, but only inside the chat.**
  `ChatToolService` has 8 read-only tools that run as the signed-in user, cap their output, and remove storage paths and secrets.
- **No credential suits an outside program.**
  The only one is a Keycloak access token, which lives for one hour and can do everything its user can.
- **Outside programs cannot sign in through Keycloak yet.**
  Keycloak is not reachable from the internet and runs in development mode ([#331](https://github.com/manta-plan/manta/issues/331)).

## Decision

1. **The MCP server is part of the backend**, at `/v1/mcp`.
2. **Rai and MCP share one set of tools.** The first release has only the read-only tools.
3. **A user signs in with a personal token** that they create in the web app.
   It works for MCP only, reads only, and expires.
   Sign-in through Keycloak follows after #331.
4. **`MCP_ENABLED` turns everything on or off for an instance.** It is off by default and separate from `CHAT_ENABLED`.

#102 names only Keycloak for sign-in, so point 3 changes that plan and needs agreement there.

Other options were considered:

- **A service of its own.**
  It would need its own sign-in, deployment, and access to the runs, to call the same backend services.
- **A program on the user's computer that calls the REST API.**
  Every user would have to install and update it, and it would still need a credential.
- **Wait for Keycloak sign-in.**
  It is the better sign-in in the long run, but it holds up the whole feature until #331 is done.
- **Let users paste their Keycloak access token.**
  It stops working after an hour, and it can change and delete projects.
- **One switch for the chat and MCP.**
  They send data to different places: the chat to the provider the administrator picked, MCP to the one the user picked.
  An organisation may allow only one of them.

## Design

```text
Outside assistant ── personal token ──▶ Caddy /v1/* ──▶ /v1/mcp ─┐
                                                                 ├─▶ shared tools ──▶ runs, playbooks, docs
Web app ── Keycloak token ──▶ Caddy /v1/* ──▶ /v1/chat (Rai) ────┘
        └─ Keycloak token ──▶ /v1/personal-tokens (create, list, revoke)
```

### MCP endpoint

- It uses the official Python library, `mcp`, over HTTP.
- It keeps no session, because the backend runs several workers ([ADR 328](0328-serve-the-backend-from-several-workers-that-share-their-limits-through-files.md)) and a request can reach any of them.
- It accepts only a personal token. A Keycloak token gets `401`.
- It refuses requests that carry an `Origin` header, which the protocol asks a server to check. So a web page in a browser cannot call it.
- Caddy needs no change, because it already forwards `/v1/*`.

### Shared tools

The registry moves out of the chat. Two things differ for MCP:

- **`run_id` is required.** In the chat it defaults to the run on the user's screen, which an outside assistant does not have.
- **`search_docs` and `search_pypsa_docs` are offered only when the chat is on.** The docs index is built only on such an instance, and each search calls the embedding model that the instance pays for.

With the chat off, MCP therefore offers 6 of the 8 tools.

### Personal tokens

A new table, `personal_tokens`:

| Column | Content |
| --- | --- |
| `user_id` | The owner. The tokens go when the user is deleted from the database. |
| `name` | What the user calls it, such as "Laptop" |
| `token_hash` | SHA-256 of the token, unique. The token itself is never stored. |
| `token_end` | The last 4 characters, so that a user can tell tokens apart |
| `expires_at` | 7 days after creation |
| `last_used_at` | Updated at most once an hour |
| `revoked_at` | Empty until the user revokes it |

- A token is `manta_pat_` followed by 32 random bytes. The prefix lets secret scanners and our own redaction recognise a leaked one.
- The token is shown once, in the answer that creates it.
- **A token lasts 7 days while MCP is being tested.** A user then creates a new one and enters it in their assistant again. The lifetime for a real release is still open. A sign-in to the web app also lasts at most 7 days.
- A user has at most 10 active tokens.
- **Guests cannot create one.** A guest cannot sign in again after their session ends, so they could never revoke it.
- **A disabled account loses access.** A personal token does not pass through Keycloak, so the backend asks Keycloak whether the account is still enabled and remembers the answer for 5 minutes. Without this, someone removed from Keycloak would keep access until the token expires.

| Route | Does |
| --- | --- |
| `POST /v1/personal-tokens` | Creates a token and returns it once |
| `GET /v1/personal-tokens` | Lists the user's tokens, without the token itself |
| `DELETE /v1/personal-tokens/{uuid}` | Revokes one, from the next request on |
| `GET /v1/mcp/status` | Tells the web app whether MCP is on |

These routes accept only a Keycloak token, so a leaked personal token cannot create another.

### Web app

A page "Access tokens" in the side menu of the home screen, shown only when MCP is on and the user is not a guest.
The user names a token, copies it once, and sees when it expires and the address of the MCP server.
The list shows the name, last 4 characters, expiry, and last use, with a button to revoke.
The page states that the assistant sends what it reads to its own provider.

### Instance settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `MCP_ENABLED` | `false` | Off: `/v1/mcp` and the token routes answer `404`, and the page is hidden |
| `MCP_CALLS_PER_MINUTE` | `60` | Tool calls per user, over all their tokens |
| `MCP_MAX_CONCURRENT` | `4` | Tool calls at once on the instance, so that MCP cannot take every request thread |

The two limits are first guesses.
They use the shared counters of ADR 328.
All three go into `backend/.env` and `scripts/deploy/instance-env.list`, so an administrator sets them in GitHub ([ADR 497](0497-inject-instance-settings-from-github.md)).

A change takes effect with the next deployment.
Turning MCP off keeps the tokens, so they work again when it is turned back on, unless they expired or were revoked.

### Logs

Each call logs the tool, whether it worked, and the IDs of the user and the token, but never the arguments or the result.
The full record of what an assistant did comes with [#88](https://github.com/manta-plan/manta/issues/88).

## Consequences

- A user can ask their own assistant about their runs, and a new read-only tool reaches Rai and MCP at once.
- **Data leaves Manta** for a provider that the user picks, and Manta cannot control what happens to it there. The privacy policy and `trust-boundaries.md` must say so before an instance turns MCP on.
- **A leaked token** lets its holder read the user's runs until it expires or is revoked.
- **Text in a log or a run name can try to instruct the assistant.** The tools mark their results as quoted data, but the outside assistant decides how to treat them. So a tool that changes something needs an approval inside Manta, and an ADR of its own.
- The backend gains a dependency, `mcp`, and a second way to sign in that has to be maintained.
- An assistant that signs in only through OAuth, which ChatGPT appears to be, cannot connect until the Keycloak sign-in exists.
- [The protocol](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) makes sign-in optional but recommends OAuth for a server over HTTP. A personal token departs from that recommendation until the Keycloak sign-in exists.
- An assistant that runs in its provider's cloud can only reach an instance that is open to the internet.

Decide how long a token lasts before the first instance offers MCP to its users.
Revisit the personal token when Keycloak sign-in works: keep it for scripts and coding tools, or remove it.

## What was tried

> [!NOTE]
> Notes for the review. Remove this section before the ADR is merged.

On 29 December 2026, a small test server outside the repository, with `mcp` 2.4.1 on Python 3.14 and the FastAPI, Starlette, and Pydantic versions that the backend pins:

- The packages install together without a conflict.
- The endpoint works as a normal FastAPI route with its own token check, on 2 workers.
- 40 calls at once from 2 users: each user got only their own answers.
- A missing or wrong token gets `401`, and a foreign `Origin` gets `403`.
- The official client connects with protocol versions `2025-11-25` and `2026-07-28`.

The implementation on the branch `feat/1017-mcp-server` was then tested against a real Keycloak and Postgres:

- The official client lists the tools and calls `list_my_runs`, on 2 workers.
- A personal token opens only `/v1/mcp`, and a web app token does not open it.
- A revoked token, an expired token, and the token of a disabled account get `401`.

Not tried: a real assistant and a deployed instance.

## Which assistants can connect

> [!NOTE]
> Notes for the review, read from each product's documentation on 29 December 2026 and not tried. Remove this section before the ADR is merged.

| Assistant | Accepts a personal token | Instance must be open to the internet |
| --- | --- | --- |
| [Claude Code](https://code.claude.com/docs/en/mcp) | Yes | Probably not |
| [Cursor](https://cursor.com/docs/mcp) | Yes | Probably not |
| [VS Code with Copilot](https://code.visualstudio.com/docs/copilot/reference/mcp-configuration) | Yes | Probably not |
| [Gemini CLI](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/tools/mcp-server.md) | Yes | Probably not |
| [Codex CLI](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) | Yes | Probably not |
| [Claude web and desktop](https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp) | Yes, as an "API key" | Yes |
| [ChatGPT](https://developers.openai.com/api/docs/guides/custom-mcp-server.md) | No such option found, only OAuth or no sign-in | Yes |

"Probably not" means that the program runs on the user's computer, so it should be enough that this computer reaches Manta. The documentation does not say so.
