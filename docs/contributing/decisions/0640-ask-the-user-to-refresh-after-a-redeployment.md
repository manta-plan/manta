<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 640: Ask the user to refresh the web app after a redeployment

| ADR        | 640                                                                    |
| ---------- | ---------------------------------------------------------------------- |
| Status     | Proposed                                                               |
| Decided in | [#640](https://github.com/manta-plan/manta/issues/640)                 |

> [!NOTE]
> This ADR was drafted with AI assistance.

## Context

A tab of the web app that stays open while its instance is redeployed gets no message, before or after.

- **During a deployment**, `scripts/deploy/vm-deploy.sh` stops the whole stack, Caddy included.
  Every request fails with a network error for a few minutes.
  The frontend handles only HTTP errors, so the user sees generic failures, and the refresh of runs and logs fails silently.
- **After a deployment**, the tab runs the old frontend against the new backend.
  If the deployment changed an API, the tab breaks in ways that look like bugs.
  The lazy-loaded chunks, such as the screenshot of the feedback form and the animation of Rai, no longer exist, so their imports fail.
- **After a deployment with `reset_data`**, the backend's database is new, so the projects and runs that the tab shows are gone.
  With `reset_accounts` too, Keycloak is imported again with new signing keys, so the next request ends the session and the user lands on the sign-in page with no reason given.

The MVP has no live redeployment, and fixes are deployed when needed.
So the aim is not to avoid the interruption, but to tell the user what happened and what to do.

## Decision

The backend names its version and its instance in two headers of every response.
The frontend compares them with what it knows, and shows a banner that asks the user to refresh or to sign in again.

The work is split in two steps, each its own PR:

1. **A deployment that resets the data.** The instance header, and a banner for a reset instance.
2. **A deployment that keeps the data.** The version header, a banner for a new version, the wait during a restart, and the cache rule for `index.html`.

Other options were considered:

- **Server-sent events that announce a deployment.**
  Every open tab would keep a connection to the backend.
  A tab that was closed or asleep during the deployment never receives the event, so the banner would still be missing for it.
  The stack is down during the deployment, so the connection breaks without a message.
- **Poll a version endpoint at an interval.**
  It adds a request per tab per interval to catch what the next request would show anyway.
- **Reload the page without asking.**
  The user could lose what they typed, such as a draft or a chat message.

## Design

**Instance ID.**
A migration creates a table with one row, whose UUID is generated when the row is created.
The ID lives in the backend's database, which both kinds of reset drop, so it changes exactly when the data is reset and at no other deployment.
Each worker reads it once when it starts, so the workers of one instance send the same value ([ADR 328](0328-serve-the-backend-from-several-workers-that-share-their-limits-through-files.md)).

**Commit.**
The backend reads `IMAGE_TAG` from its environment, which `docker/compose-deploy.yaml` sets for the deployed images.
An instance that runs without a tag, such as a development stack, sends no commit header.

**Headers.**
A middleware adds `X-Manta-Instance-Id` and `X-Manta-Commit` to every response.
The app calls the API on its own origin, through Caddy or the Vite proxy, so the browser lets the frontend read them without CORS settings.

**Frontend.**
`authorisedFetch` keeps the first instance ID it sees, and the commit built into the bundle is the other value to compare with.

| What the frontend sees                                  | What it shows                                             |
| ------------------------------------------------------- | --------------------------------------------------------- |
| The instance ID differs from the first one it saw       | The instance was reset: sign in again                     |
| A signed-in request ends in 401 after the token refresh | The same message, when the ID changed; otherwise as today |
| The commit differs from the bundle's                    | A new version is available: refresh                       |
| A network error                                         | Manta is restarting, then a check once `/v1/health` answers |
| `vite:preloadError`                                     | A new version is available: refresh                       |

A banner appears once, stays until the user acts, and never reloads the page itself.
A bundle that was built without a commit, which the frontend knows as `unknown`, never shows the new-version banner.

**Caddy.**
`index.html` is served with `Cache-Control: no-cache`, so a refresh loads the new bundle and not a cached one.

## Consequences

A user who keeps a tab open through a deployment sees what happened and what to do, instead of generic errors and a bare sign-in page.
The backend gains one table and one middleware, the frontend gains a banner and a restart check, and Caddy gains one header rule.
The new-version banner needs the commit in the frontend image, which [#437](https://github.com/manta-plan/manta/pull/437) adds to the bundle and which the image build must pass in.

A tab that is not used during a deployment shows nothing until its next request.
That is enough here, because nothing is wrong until the tab asks the backend for something.

Revisit this when Manta gets live redeployments.
Then the stack no longer goes down, and a banner may need to say that an update is ready rather than that Manta restarted.
