<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 497: Inject per-instance settings into a deployment from GitHub

| ADR        | 497                                                                                   |
| ---------- | ------------------------------------------------------------------------------------- |
| Status     | Implemented in [#498](https://github.com/manta-plan/manta/pull/498), 2 December 2026. [ADR 666](0666-let-a-deploy-run-override-the-settings-of-an-instance.md) supersedes the order in which a value is looked up. |
| Decided in | _To be filled in by the author: the issue, meeting or PR where this was decided._      |

> [!NOTE]
> This ADR was drafted with AI assistance.
> The author reviews it, and writes the intent and the "Decided in" row in their own words.

## Context

A deployed backend needs settings that differ per instance or must stay out of the repository.
The first two are `FEEDBACK_SCRIPT_URL` and `FEEDBACK_SCRIPT_SECRET`, which point the feedback dialog at a Google Apps Script web app.
A third is `GUEST_LOGIN_ENABLED`, which the workflow set to `false` only when the VM was called `app`.
More will follow, such as an address for a mail service or a key for a model provider.

Three facts of the current deployment rule out the obvious routes.

- `backend/.env` is tracked in git, and Compose loads it into the backend (`env_file`).
  Every deployment checks the commit out again with `git checkout --force`, so a value typed into that file on a VM is lost at the next deployment.
- The VMs run without a service account, so a VM cannot fetch a secret from GCP by itself.
- The only place that holds deployment credentials is GitHub, where the Deploy workflow (`deploy.yml`) runs.
  A manual deployment, which runs the same scripts by hand with `gcloud` and SSH, has no GitHub at all.

Before this decision a deployed instance had no way to receive these values, so the feedback endpoint answered `503` there.

## Decision

GitHub secrets and variables are the source of truth for an instance's settings.
On every deployment the Deploy workflow writes the settings that are set to a root-only file on the VM, and Compose passes that file to the backend after `backend/.env`.
A file in the repository lists which names the workflow may send.

Other options were considered:

- **Edit `backend/.env` on the VM.**
  The next deployment overwrites it.
- **Pass each setting as an argument to `vm-deploy.sh`.**
  The value is visible in the VM's process list, and every new setting needs a flag, a line in the workflow and a line in the script.
- **Name each setting in the workflow, the script and `compose-deploy.yaml`, as `GUEST_LOGIN_ENABLED` was.**
  This suits a setting with a default that the workflow computes, but it adds a line to three files for each secret.
- **GCP Secret Manager.**
  It needs an identity on every VM, which the deployment avoids on purpose, and an IAM binding per VM.
  It is the better fit if VMs get a service account later.
- **Encrypted values in the repository, such as SOPS.**
  The decryption key then has to reach each VM, which is the problem again.

## Design

```text
GitHub secrets and variables                  Deploy job
  repository                                    scripts/deploy/render-instance-env.sh
  environment <vm_name>          ─────────▶     keeps the names in instance-env.list
                                                      │ over SSH, on stdin
                                                      ▼
                                              VM: /etc/manta/instance.env (root, mode 600)
                                                      │ env_file, after backend/.env
                                                      ▼
                                              backend container
```

**What is injected.**
`scripts/deploy/instance-env.list` holds one environment variable name per line.
To inject a new setting, add its name there and set it in GitHub.
A name that is set nowhere is left out, and the backend uses its default.

**Where a value comes from.**
The workflow reads the name from the secrets first and the variables second, so a secret wins over a variable of the same name.
Each VM already has a GitHub environment named after it, and GitHub lets an environment's secret or variable override the repository's.
A setting on the repository therefore applies to every VM, and the same setting on one VM's environment overrides it for that VM.
That lets `app` use the production feedback sheet while a pentest VM uses a test sheet or none, and lets `app` turn guest logins off with `GUEST_LOGIN_ENABLED=false` on its environment, instead of the workflow testing the VM's name.

**How it reaches the VM.**
`render-instance-env.sh` prints the settings as a Compose env file, each as `NAME='value'`.
The workflow sends the output over SSH on stdin and writes it to `/etc/manta/instance.env` with mode 600, in a directory only root can enter.
The file lives outside the checkout, so a deployment does not overwrite it, and the workflow replaces it every time, so a setting removed in GitHub is removed from the VM at the next deployment.
The values never appear in a command line.

**How the backend reads it.**
`docker/compose-deploy.yaml` adds the file to the backend's `env_file` after `backend/.env`, with `required: false`, and Compose lets a later file win.
Compose accepts a missing file, so a local run and a manual deployment still start.
`vm-deploy.sh` also hands the file to Compose as a second `--env-file`, so a `${NAME:-default}` that a compose file substitutes, such as `GUEST_LOGIN_ENABLED` in `compose-dev-backend.yaml`, resolves from it.
A value that a compose file sets without such a substitution stays out of reach, and needs one before it can be injected.
Settings for another service need an `env_file` line on that service.

**Limits on a value.**
A value must not contain a single quote or a line break, because the quoting that keeps Compose from reading `#` and `$` in a secret has no escape for them.
The renderer fails the deployment with a message that names the setting.

**Other ways to deploy.**
Local development keeps using `backend/.env`.
A deployment that does not run the workflow, such as the manual one, does not write the file: an administrator creates it on the VM in the same format.

## Consequences

Adding a setting takes one line in the repository and one entry in GitHub, and no change to the workflow, the script or the compose file.
A value reaches an instance without entering git, and an administrator can give each VM its own.

The values now exist in plaintext in a root-only file on each VM, and they change only through GitHub: rotating a secret means updating it there and deploying again.
The workflow puts the `secrets` and `vars` contexts in the environment of one step that runs only the renderer, so that step sees every secret of the repository.
Anyone who can change `instance-env.list`, `render-instance-env.sh` or `deploy.yml` on a branch the workflow runs from can therefore read them, and review of those files has to treat them so.
Restricting the deployment branches of the environments that hold production values limits the damage.

Moving to GCP Secret Manager is worth revisiting if the VMs get a service account, or if the list of settings grows past a handful.
