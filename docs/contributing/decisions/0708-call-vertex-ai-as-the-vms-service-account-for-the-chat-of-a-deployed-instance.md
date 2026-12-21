<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 708: Call Vertex AI as the VM's service account, with no API key

| ADR        | 708                                                     |
| ---------- | ------------------------------------------------------- |
| Status     | Proposed, 10 December 2026                              |
| Decided in | [#708](https://github.com/manta-plan/manta/pull/708)    |

> [!NOTE]
> This ADR was drafted with AI assistance.
> The author reviews it, and writes the motivation below in their own words.

## Context

<!-- The author writes this paragraph by hand: why the chat should run on a deployed instance now, and for whom. -->

The in-app chat answers from the docs and the user's runs, with Gemini as its model (gemini 3.5 flash-lite and gemini embedding model 2.0).
Each request to Gemini has to be signed, either with an API key or as a Google Cloud identity.
An API key has no good place on a deployed instance:

- [ADR 497](0497-inject-instance-settings-from-github.md) injects settings from GitHub into a file on the VM, so a key would be a long-lived secret that lies on every instance.
- An API key for Vertex AI that is bound to a service account needs an organisation policy relaxed in the hosting project.
- The VM already runs as a service account, `manta-vm-monitoring`, which [ADR 616](0616-send-logs-and-metrics-of-a-deployed-instance-to-google-cloud.md) limited to writing logs and metrics, with the two access scopes that match.

The deployed stack also had no service that fills the chat's docs index: `docs-ingest` was part of `compose-dev-chat.yaml`, which a deployment does not use.

## Decision

The chat calls Gemini through Vertex AI, as the service account of the VM it runs on, with Application Default Credentials.
No API key is used anywhere, neither on a VM nor in GitHub.
The service account gains the role `roles/aiplatform.user`, and a VM gets the access scope `cloud-platform`, so that the roles of the service account alone decide what the VM may do.
Every deployment of an instance that has the chat on brings the docs index in line with the deployed commit.

The chat runs on a VM only.
The local stack keeps it off, and a developer tries a change to the chat by deploying its branch to a VM in a project with Vertex AI access, such as `manta-dev`.

Other options were considered:

- **An API key in `/etc/manta/instance.env`, from a GitHub secret.**
  It is a long-lived credential on the VM that someone has to rotate, and a copy of it works from anywhere.
- **An API key for local development only.**
  It is a secret that someone has to store and rotate, and a second code path that no instance runs.
- **A developer's own `gcloud` login on a laptop.**
  Each developer needs the role in the project, and the stack has to mount their credentials into the backend and `docs-ingest` containers.
- **A key file of the service account.**
  It has the same faults as an API key, and Google Cloud advises against it where a service account can be attached.
- **Reading the token from the metadata server with the backend's own HTTP client.**
  It needs no new dependency, but `google-auth` already finds, keeps, and refreshes the token, and reports a missing credential in one exception.
- **A second service account for the chat.**
  A VM runs as one service account, so the backend would need a key file for the second one.
- **Scopes that list Vertex AI next to logging and monitoring.**
  Google Cloud recommends the `cloud-platform` scope with roles that decide, and a scope per API has to change with every API the VM uses later.
- **Adding `compose-dev-chat.yaml` to the files a deployment starts.**
  `vm-deploy.sh` comes from the branch the workflow runs from and not from the deployed commit, so it would fail on every commit that predates the file.

## Design

```text
GitHub environment of the VM
  CHAT_ENABLED, CHAT_BASE_URL, CHAT_MODEL, CHAT_EMBED_*, CHAT_PYPSA_DOCS_*
        │ Deploy workflow (ADR 497)
        ▼
VM  /etc/manta/instance.env
  backend ──────┐
                ├── token ◀── Application Default Credentials ◀── metadata server
  docs-ingest ──┘                                                 (service account of the VM)
        │ Authorization: Bearer <token>
        ▼
  Vertex AI ─┬─ OpenAI-compatible API ──▶ google/gemini-3.5-flash-lite (answers)
             └─ :embedContent ──────────▶ gemini-embedding-2 (embeds, 1024 dimensions)
```

**How the chat signs a request.**
`chat_auth_headers` in `chat_config.py` sends a Bearer token that `google-auth` gets with the `cloud-platform` scope.
One token source per process keeps the token and refreshes it only when it has expired, one thread at a time.
The chat model and the embeddings both go through it, and the ingest asks for the headers again for each batch.
A machine without credentials, or with credentials that cannot be refreshed, raises `ChatCredentialsError`, which the chat turns into its `model_unavailable` error and the ingest into an `EmbeddingError`.
There is no auth mode and no key setting.

**The two Vertex AI calls.**
The chat model goes through Vertex AI's OpenAI-compatible API, at `https://aiplatform.googleapis.com/v1/projects/<project>/locations/global/endpoints/openapi`, with the `google/` prefix on the model.
Vertex AI does not serve `gemini-embedding-2` through that API, so the embeddings use its own `:embedContent` call at `https://aiplatform.googleapis.com/v1beta1/projects/<project>/locations/global`, which `CHAT_EMBED_API=vertex` selects and which is the default.
That call takes one text, so the ingest sends one request for each chunk.
Both models are served in the location `global` only.

**The VM's identity.**
Someone who administers IAM in the hosting project turns Vertex AI on and grants `roles/aiplatform.user` to `manta-vm-monitoring`, once, by hand, with the commands that [Test deployment](../test-deployment.md#ai-chat) lists.
`gcp-ensure-vm.sh` creates a VM with the scope `cloud-platform`.
An existing VM keeps its scopes until someone stops it and changes them.

**The settings.**
`instance-env.list` lists `CHAT_ENABLED`, the two base URLs, the two model names, `CHAT_EMBED_API`, and the four `CHAT_PYPSA_DOCS_*` settings of the PyPSA documentation.
None is a secret.
An instance without them keeps the chat off.

**The docs index.**
`docker/compose-deploy.yaml` defines `docs-ingest`, on the backend's image, with the checkout's `docs/` folder mounted, behind the Compose profile `chat`.
`vm-deploy.sh` turns the profile on when the instance's settings have `CHAT_ENABLED='true'`, and waits up to 10 minutes for the service to finish.
The service embeds new and changed pages, deletes removed ones, skips the rest, and exits.
It also downloads the user guide of the PyPSA documentation from `https://docs.pypsa.org` and indexes it the same way, as a second source.
When it fails, the deployment succeeds with a warning that names the likely cause, and the chat answers from the index of the previous deployment.

**Development and tests.**
`compose-dev-chat.yaml` is gone, and the local stack has no `docs-ingest`.
The backend's tests replace `chat_auth_headers` with one that sends no header, so they need no Google Cloud credentials.

## Consequences

The chat needs no key in GitHub or on the VM, and there is no secret to rotate.
Turning it on is a few variables on the VM's environment and two commands in the hosting project.

Trying a change to the chat takes a deployment of its branch to a VM, which is slower than a local restart.
The chat runs on the same code path in development as on every instance.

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
A deployment of an instance with the chat also reaches `docs.pypsa.org`.

Vertex AI bills each token, and the embeddings of every docs page once per model: `reset_data` and a change of `CHAT_EMBED_MODEL` embed all pages again.

This decision holds for the current deployment, which is one VM for each instance on Google Cloud.
A deployment elsewhere has no metadata server, and needs another source of credentials and a decision of its own.
