<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 102: Let an assistant propose a change that the user accepts in Manta

| ADR        | 102                                                                                                                     |
| ---------- | ----------------------------------------------------------------------------------------------------------------------- |
| Status     | Proposed, 30 December 2026                                                                                              |
| Decided in | _To be filled in by the author: the comment on [#102](https://github.com/manta-plan/manta/issues/102) or the meeting._ |

> [!NOTE]
> This ADR was drafted with AI assistance.
> The author reviews it and writes the "Decided in" row in their own words.

## Context

Rai and the assistants that connect through the Model Context Protocol (MCP) can only read.
The next tools change something: they start a run or build a dashboard ([#102](https://github.com/manta-plan/manta/issues/102), [#1017](https://github.com/manta-plan/manta/issues/1017)).

Three facts shape the decision:

- **A language model can be wrong or misled.**
  Text in a log or a run name can try to instruct it.
- **Manta does not control an outside assistant.**
  It may ask its user before it calls a tool, or it may not, and Manta cannot tell.
- **A run costs computing time**, and other users wait for the same machine.

## Decision

1. **A tool never changes anything. It stores a proposal**, and only the signed-in user accepts it, in the web app.
2. **The user accepts exactly what they saw.** A proposal is checked and fixed when it is made, and is never edited afterwards.
3. **An accepted proposal goes through the same service as a change made by hand**, with the same permissions, checks, and limits.
4. **A proposal is applied at most once.**
5. **An outside assistant needs a token with permission to propose**, which is off unless the user ticks it.
6. **`AI_CHANGES_ENABLED` turns all of this on for an instance.** It is off by default.

Other options were considered:

- **Rely on the confirmation of the outside assistant.**
  Manta cannot check that it was asked for or what it showed.
- **Let the assistant pass on the user's yes, as a second tool call.**
  A misled model can make that call too.
- **Keep the proposal in the chat only.**
  An outside assistant has no Manta chat, and a proposal kept in the browser could be changed there.
- **Apply the change and offer undo.**
  A run that has started has already used the machine.

## Design

```text
Rai ─────────────────────┐
                         ├─▶ shared tools ──▶ proposal (pending)
Outside assistant (MCP) ─┘                         │
                                                   ▼
User in the web app ── Keycloak token ──▶ accept ──▶ run or dashboard service
                                      └─▶ reject
```

- **The backend** owns the proposals, in a table of their own. A proposal is pending, being applied, accepted, rejected, or failed. It expires after 24 hours, and a user has at most 20 pending ones.
- **Accepting** first marks the proposal as being applied and saves that, then applies it. If the backend stops in between, the proposal stays marked, so a change is never made twice.
- **A run proposal names one revision of the data record.** If its scenario has moved on when the user accepts, the proposal fails and nothing runs.
- **The proposal routes accept only a Keycloak token**, so a personal token cannot accept what it proposed.
- **The web app** shows a proposal of Rai in the chat, and every pending one behind an indicator in the header. The review shows who proposed it and the whole change.

## Consequences

- A new tool that changes something needs a kind of proposal and a way to show it, and gets the approval with it.
- The user has to open Manta to accept what an outside assistant proposed.
- Manta keeps who proposed a change, when, and what was decided. This is not the full audit record, which comes with [#88](https://github.com/manta-plan/manta/issues/88).
- A proposal that stays marked as being applied after a crash needs a look at the runs, because Manta does not know how far it came.
- A token that can propose and leaks lets its holder fill the user's list with proposals, but not apply one.
