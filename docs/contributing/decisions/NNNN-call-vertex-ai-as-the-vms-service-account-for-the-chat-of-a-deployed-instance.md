<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR NNNN: Call Vertex AI as the VM's service account for the chat of a deployed instance

| ADR        | NNNN                                                    |
| ---------- | ------------------------------------------------------- |
| Status     | Proposed, 10 December 2026                              |
| Decided in | the PR that adds this ADR, linked once it has a number  |

> [!NOTE]
> This ADR was drafted with AI assistance.
> The author reviews it, writes the motivation below in their own words, and replaces `NNNN` with the number of the PR that adds it, here, in the file name, in the [index](index.md), and in `mkdocs.yml`.

## Context

<!-- The author writes this paragraph by hand: why the chat should run on a deployed instance now, and for whom. -->

The in-app chat answers from the docs and the user's runs, with Gemini as its model, and so far it runs in the dev stack only.
There, a developer's API key for Gemini comes from 1Password through `op run`, for the one command that starts the stack.

A deployed instance has no such source for a key.

- [ADR 497](0497-inject-instance-settings-from-github.md) injects settings from GitHub into a file on the VM, so a key would be a long-lived secret that lies on every instance.
- An API key for Vertex AI that is bound to a service account needs an organisation policy relaxed in the hosting project.
- The VM already runs as a service account, `manta-vm-monitoring`, which [ADR 616](0616-send-logs-and-metrics-of-a-deployed-instance-to-google-cloud.md) limited to writing logs and metrics, with the two access scopes that match.

The deployed stack also has no service that fills the chat's docs index: `docs-ingest` is part of `compose-dev-chat.yaml`, which a deployment does not use.

## Decision

On a deployed instance the chat calls Gemini through Vertex AI, as the service account of its VM, with Application Default Credentials.
The service account gains the role `roles/aiplatform.user`, and a VM gets the access scope `cloud-platform`, so that the roles of the service account alone decide what the VM may do.
Every deployment of an instance that has the chat on brings the docs index in line with the `docs/` folder of the deployed commit.

Local development keeps the API key.

Other options were considered:

- **An API key in `/etc/manta/instance.env`, from a GitHub secret.**
  It is a long-lived credential on the VM that someone has to rotate, and a copy of it works from anywhere.
- **A key file of the service account.**
  It has the same faults, and Google Cloud advises against it where a service account can be attached.
- **Reading the token from the metadata server with the backend's own HTTP client.**
  It needs no new dependency, and works on a Google Cloud VM only. `google-auth` finds the same token there and a developer's own login on a laptop, with the one code path.
- **A second service account for the chat.**
  A VM runs as one service account, so the backend would need a key file for the second one.
- **Scopes that list Vertex AI next to logging and monitoring.**
  Google Cloud recommends the `cloud-platform` scope with roles that decide, and a scope per API has to change with every API the VM uses later.
- **Adding `compose-dev-chat.yaml` to the files a deployment starts.**
  `vm-deploy.sh` comes from the branch the workflow runs from and not from the deployed commit, so it would fail on every commit that predates the file.

## Design

```text
GitHub environment of the VM
  CHAT_ENABLED, CHAT_AUTH_MODE, CHAT_BASE_URL, CHAT_MODEL, ...
        │ Deploy workflow (ADR 497)
        ▼
VM  /etc/manta/instance.env
  backend ──────┐
                ├── token ◀── Application Default Credentials ◀── metadata server
  docs-ingest ──┘                                                 (service account of the VM)
        │ Authorization: Bearer <token>
        ▼
  Vertex AI, OpenAI-compatible API ──▶ Gemini
```

**How the chat signs a request.**
`CHAT_AUTH_MODE` is `api_key` by default, and `gcp_service_account` on a deployed instance.
In the second mode `chat_auth_headers` in `chat_config.py` ignores the key and sends a token that `google-auth` gets and refreshes.
The chat model and the embeddings both go through it, and the ingest asks for the headers again for each batch.
A machine without credentials, and a mode that does not exist, give the chat's `model_unavailable` error and an `EmbeddingError` in the ingest.

**The VM's identity.**
Someone who administers IAM in the hosting project turns Vertex AI on and grants `roles/aiplatform.user` to `manta-vm-monitoring`, once, by hand, with the commands the README lists.
`gcp-ensure-vm.sh` creates a VM with the scope `cloud-platform`.
An existing VM keeps its scopes until someone stops it and changes them.

**The settings.**
`instance-env.list` gains `CHAT_ENABLED`, `CHAT_AUTH_MODE`, the two base URLs and the two model names.
None is a secret.
An instance without them keeps the chat off.

**The docs index.**
`docker/compose-deploy.yaml` defines its own `docs-ingest`, on the backend's image, with the checkout's `docs/` folder mounted, behind the Compose profile `chat`.
`vm-deploy.sh` turns the profile on when the instance's settings have `CHAT_ENABLED='true'`.
The service embeds new and changed pages, deletes removed ones, skips the rest, and exits.
When it fails, the deployment succeeds with a warning, and the chat answers from the index of the previous deployment.

## Consequences

A deployed instance can offer the chat with no key in GitHub, on the VM, or in 1Password.
Turning it on is six variables on the VM's environment and two commands in the hosting project.

A VM now holds credentials that can spend money.
ADR 616 stated that a compromised instance could only write false logs and metrics; with this decision it can also call models on the project's bill.
The metadata server answers every container on the VM, and that includes the block containers that run a user's playbook, so a user's code can get such a token too.
The role limits a token to calling models, and a budget alert on the project is the only guard against the cost.
A rule on the VM that lets only the backend and `docs-ingest` reach the metadata server would close this, and needs a decision of its own.

The `cloud-platform` scope no longer limits the VM by itself.
A role granted to `manta-vm-monitoring` later reaches every VM that runs as it, so each grant needs the care a scope gave before.
The name of the service account no longer says all it does.

The backend depends on `google-auth`.

The docs index of an instance changes only with a deployment.
The chat answers from the docs of the deployed commit, which is what the instance runs.

Vertex AI bills each token, and the embeddings of every docs page once per model: `reset_data` and a change of `CHAT_EMBED_MODEL` embed all pages again.

This decision holds for the current deployment, which is one VM for each instance on Google Cloud.
A deployment elsewhere keeps the API key mode, or needs another source of credentials.
