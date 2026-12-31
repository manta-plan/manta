<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Test deployment

This page shows how the core team sets up its internal test instance of Manta.

> [!IMPORTANT]
> This page is for the Manta core team.
> It documents an ad-hoc prototype instance on our own GCP project and is not a supported way to deploy Manta.
> To try Manta yourself, see [Running Manta locally](https://github.com/manta-plan/manta/blob/main/README.md#running-manta-locally).

Currently a test instance is deployed for internal purposes on a GCP VM, at `https://<vm_name>.manta-plan.org`.
It runs the same stack as [Running Manta locally](https://github.com/manta-plan/manta/blob/main/README.md#running-manta-locally): `compose-dev-fullstack.yaml`, so the frontend's Caddy serves the app on ports 80 and 443.

## Deploying

Deployments run from GitHub, by hand: **Actions > Deploy > Run workflow** ([`deploy.yml`](https://github.com/manta-plan/manta/blob/main/.github/workflows/deploy.yml)).
The inputs are:

| Input            | Meaning                                                                            |
| ---------------- | ---------------------------------------------------------------------------------- |
| `vm_name`        | VM name, also the subdomain (`<vm_name>.manta-plan.org`)                           |
| `gcp_project`    | GCP project that hosts the VM                                                      |
| `machine_type`   | GCP machine type of a new VM (default: the repository variable `GCP_MACHINE_TYPE`) |
| `disk_size_gb`   | boot disk size of a new VM, in GB (default 100)                                    |
| `gcp_zone`       | GCP zone of the VM (default: the variable `GCP_ZONE`)                              |
| `ref`            | branch, tag, or SHA to deploy (default `main`)                                     |
| `reset_data`     | delete the instance's data (database, files) first, and keep the user accounts     |
| `reset_accounts` | with `reset_data`, also delete the user accounts and the admin login               |
| `dry_run`        | only check the configuration, authentication, and permissions                      |

## Deploying a new instance

A deployment to a `vm_name` that has no VM yet creates the VM.
Some settings apply only then, so set them before that first deployment:

1. If the hosting project is new, prepare it once, as [Prepare a project](#prepare-a-project) describes.
2. Create the environment of the VM under **Settings > Environments**, with the `vm_name` as its name.
3. On that environment, set what the instance needs from the start.
   Set the variable `GCP_ZONE` if the VM goes in another zone than the repository's (see [Machine type, disk, and zone](#machine-type-disk-and-zone)).
   Set the secrets `MANTA_ADMIN_USERNAME` and `MANTA_ADMIN_PASSWORD` if others can reach the instance (see [Replacing the default admin login](#replacing-the-default-admin-login)).
   Set every other [instance setting](#instance-settings) that the instance needs.
4. Run the workflow with `dry_run` ticked.
   It checks the configuration, the authentication, and the permissions, and that the machine type exists in the zone and the subdomain is free.
5. Run the workflow again without `dry_run`.
   Fill in `machine_type` and `disk_size_gb`, and the [limits](#limits-and-workers) that fit the machine type.
6. To create user accounts on the instance, add it to `USER_SYNC_INSTANCES`, as the [user sync](https://github.com/manta-plan/manta/blob/main/tools/user-sync/README.md) describes.

Keycloak creates the admin login when it starts on an empty database, which is the case on a new VM.
So an admin login that is set before the first deployment needs no reset.

## Machine type, disk, and zone

`machine_type` applies only when the workflow creates the VM.
If the VM already exists, it keeps its machine type, and the workflow warns when you enter a different one.
To resize an existing VM, stop it and edit its machine type in GCP.
The workflow chooses the boot disk type from the machine series.
The older series that accept Persistent Disk, such as E2 and N2, get `pd-balanced`.
Every later series, such as C4 and N4, accepts only Hyperdisk and gets `hyperdisk-balanced`.
So does a bare metal machine type of any series, such as `c3-standard-192-metal`.

`disk_size_gb` also applies only when the workflow creates the VM.
If the VM already exists, it keeps its boot disk, and the workflow warns when you enter a different size.
To give an existing VM more disk, resize the disk in GCP.

The workflow creates a VM in the zone of the repository variable `GCP_ZONE`.
To put one VM in another zone, set `GCP_ZONE` on that VM's environment (**Settings > Environments**) before its first deployment, or enter `gcp_zone` on every deployment of it.
The workflow looks for a VM only in that zone, so if you change the zone of an existing VM, the next deployment creates a second VM there.
The [user sync](https://github.com/manta-plan/manta/blob/main/tools/user-sync/README.md) takes the zone from the VM's entry in `USER_SYNC_INSTANCES`, so set `zone` there too.

## Limits and workers

Below `dry_run`, the Deploy form has one optional input for each limit of the instance, and one for the number of backend workers.
The table below shows them.

| Input                                | Setting it overrides                                             |
| ------------------------------------ | ---------------------------------------------------------------- |
| `manta_block_memory_limit_mb`        | memory limit of a block container, in MiB (`0` is no limit)      |
| `manta_block_cpu_limit`              | CPU limit of a block container, such as `4` or `2.5` (`0` is no limit) |
| `datarecord_session_memory_limit_mb` | memory limit of a datarecord session container, in MiB (`0` is no limit) |
| `datarecord_session_cpu_limit`       | CPU limit of a datarecord session container (`0` is no limit)    |
| `manta_max_concurrent_playbook_runs` | runs that go at once on the instance                             |
| `manta_max_concurrent_runs_per_user` | active runs one user may have                                    |
| `guest_logins_per_client_per_hour`   | guest sign-ins per hour from one address                         |
| `guest_logins_per_hour`              | guest sign-ins per hour in total                                 |
| `manta_block_timeout_seconds`        | longest time one block may run, in seconds                       |
| `manta_playbook_timeout_seconds`     | longest time a playbook run may take, in seconds                 |
| `datarecord_session_max_idle_minutes` | minutes an unused datarecord session is kept                    |
| `app_workers`                        | processes that serve the backend                                 |

Each input has the name of its setting in [`backend/.env`](https://github.com/manta-plan/manta/blob/main/backend/.env), in lower case.
If you leave an input empty, the instance uses its [instance setting](#instance-settings) of that name, or the default in `backend/.env`.
An input applies to that deployment only: the next deployment that leaves it empty goes back to the instance setting or the default.
So use an input to try a value, and an instance setting to keep it.
The workflow checks that each input is a number before it builds anything, and lists the inputs you filled in on the run's summary page.

The defaults in `backend/.env` are for a `c4-highmem-4` VM, which has 4 virtual cores and 31 GB of memory.
If you deploy to another machine type, consider other values for the settings that depend on the machine.
The table below shows those settings, with the values for two larger machine types.
It also has the memory limit of a session, which is the same on every machine.

| Setting                              | `c4-highmem-4`, the default | `c4-highmem-48` | `c4-highmem-96` |
| ------------------------------------ | --------------------------- | --------------- | --------------- |
| Virtual cores and memory             | 4 and 31 GB                 | 48 and 372 GB   | 96 and 744 GB   |
| `MANTA_MAX_CONCURRENT_PLAYBOOK_RUNS` | 2                           | 24              | 48              |
| `MANTA_MAX_CONCURRENT_RUNS_PER_USER` | 1                           | 2               | 2               |
| `MANTA_BLOCK_MEMORY_LIMIT_MB`        | 10240                       | 12288           | 12288           |
| `MANTA_BLOCK_CPU_LIMIT`              | 1                           | 1               | 1               |
| `DATARECORD_SESSION_MEMORY_LIMIT_MB` | 3072                        | 3072            | 3072            |
| `DATARECORD_SESSION_CPU_LIMIT`       | 1                           | 2               | 2               |
| `GUEST_LOGINS_PER_HOUR`              | 60                          | 300             | 600             |
| `APP_WORKERS`                        | 2                           | 4               | 4               |

Only the values for the `c4-highmem-48` are measured: in the stress tests of [#328](https://github.com/manta-plan/manta/issues/328), that VM held 100 active users with them.
The values for the other two machine types are scaled from those measurements, and are not measured on those machines.
The memory limit of a session is not measured on any of the three.
The stress tests ran with 1536 MiB, but sessions on the [release instance](#the-release-instance) were later killed at that limit, so the table has twice that.
As a rule, allow one run at once for each physical core of the machine, which is half of its virtual cores.
On the `c4-highmem-48`, eight backend workers were no faster than four, so the `c4-highmem-96` keeps four.
The workflow adds a notice to a run that names another machine type and leaves one of these inputs empty.

## Resetting an instance

A deployment keeps the instance's data by default.
Two inputs of the Deploy form delete it first:

- `reset_data` deletes the projects with their runs and dashboards, the stored files, and Prefect's history.
  It keeps the user accounts and the admin login, so the same people can sign in afterwards, to an instance with no data.
  Keycloak holds the accounts in a database of its own, in the Postgres that the backend and Prefect also use: the reset drops every other database there and creates the backend's and Prefect's again, empty.
- `reset_accounts`, ticked together with `reset_data`, deletes the accounts and the admin login as well, so the instance starts as a new one does.
  The preflight stops a run that ticks `reset_accounts` alone.

Both keep the certificate of the hostname.
After a reset with `reset_accounts`, run the [user sync](https://github.com/manta-plan/manta/blob/main/tools/user-sync/README.md) by hand to create the accounts of the user sheet again.

## How a deployment works

The workflow builds the images in CI and pushes them to GitHub Container Registry as `ghcr.io/manta-plan/manta-<name>`, tagged with the commit SHA.
It skips any image that already exists for the commit.
It then creates the VM and its firewall rules if they don't exist, points a Cloud DNS record at it, and runs [`scripts/deploy/vm-deploy.sh`](https://github.com/manta-plan/manta/blob/main/scripts/deploy/vm-deploy.sh) on the VM.
The VM builds nothing: it checks out `ref` for the compose files, pulls the images, and starts the stack ([`docker/compose-deploy.yaml`](https://github.com/manta-plan/manta/blob/main/docker/compose-deploy.yaml) points the services at them and adds restart policies).
The frontend's Caddy gets and renews a Let's Encrypt certificate for the hostname by itself, so nothing else needs to be installed or configured by hand.
The certificate lives in the `caddy-data` volume and survives redeployments, including a [reset](#resetting-an-instance).
For how HTTPS is configured, see [docker/README.md](https://github.com/manta-plan/manta/blob/main/docker/README.md#https-on-a-domain).

The VM pulls the images without logging in, so the five packages must be public.
GitHub creates them private on the first publish: in the organisation's **Packages**, open each `manta-*` package, then **Package settings > Change visibility > Public**.
This is needed once.

On the VM, only the frontend's Caddy publishes ports, 80 and 443: the compose override drops the published port of every other service.
Caddy publishes the two ports on every interface of the VM.
To publish them on one address, such as `127.0.0.1` or a private address behind a load balancer, set the repository variable `BIND_IP`.
To override it for one VM, set the same variable on that VM's environment.
The next deployment applies it, with no change to the scripts.

## Instance settings

Some settings differ per instance and must stay out of the repository, such as the address and secret of the feedback script.
A deployment injects them into the backend from GitHub:

1. Add the name of the setting to [`scripts/deploy/instance-env.list`](https://github.com/manta-plan/manta/blob/main/scripts/deploy/instance-env.list).
   `FEEDBACK_SCRIPT_URL`, `FEEDBACK_SCRIPT_SECRET`, `GUEST_LOGIN_ENABLED`, `MANTA_ADMIN_USERNAME`, `MANTA_ADMIN_PASSWORD`, `CARTO_API_KEY`, and `ESRI_API_KEY` are listed already.
   So are the settings that the [Deploy form](#limits-and-workers) has an input for.
2. Set it under **Settings > Secrets and variables > Actions**, as a secret if its value is sensitive and as a variable if not.
   A setting on the repository applies to every VM.
   The same setting on a VM's environment (**Settings > Environments**) overrides it for that VM.
   When a secret and a variable have the same name, the secret wins.
3. Deploy.
   The workflow writes the settings that are set to `/etc/manta/instance.env` on the VM, readable by root only, and the backend reads that file after `backend/.env`.
   Compose reads it too, so a setting that a compose file substitutes as `${NAME:-default}`, such as `GUEST_LOGIN_ENABLED`, takes its value from it.

A setting that is set nowhere is left out, and the backend uses its default.
Removing a setting in GitHub removes it from the VM at the next deployment.
An input of the Deploy form that is filled in wins over the secret or variable of the same name, for that deployment.
A value must not contain a single quote or a line break.
Guests can sign in unless `GUEST_LOGIN_ENABLED` is `false`: set that variable on the environment of an instance that only existing users may use.
The Prefect API requires the login in `PREFECT_API_AUTH_STRING`, as `user:password`: set it as a secret, because the default in `backend/.env` is public.
A deployment that does not run the workflow, such as a manual one, does not write the file: create it on the VM with mode 600, one `NAME='value'` per line.

## Basemap keys

The map's basemaps come from CARTO (the vector basemaps) and Esri (World Imagery, the satellite basemap), and both ask for an API key in a public app.
Set the keys as the repository secrets `CARTO_API_KEY` and `ESRI_API_KEY`, so every VM gets them.
The backend hands them to the frontend at `GET /v1/basemaps/config`, so one frontend image serves instances with and without keys.

The keys are public: the browser sends them with every basemap request.
CARTO and Esri restrict them to `*.manta-plan.org` by referrer instead, so a key does not work from `localhost`.
Without keys, as in local development, the map uses the anonymous basemaps.

The Esri key expires a year after it is made: the current one, set on 2026-12-11, expires on 2027-12-11.
Make a new one in the ArcGIS account before then, set the secret again, and update the date here.

## Replacing the default admin login

Every instance starts with the user `manta-admin`, password `manta-admin`.
On an instance that others can reach, such as `pentest`, replace that login with a random one, set as secrets on the VM's environment:

```bash
username="admin-$(openssl rand -hex 4)"
password="$(openssl rand -base64 24)"
echo "$username $password"
gh secret set MANTA_ADMIN_USERNAME --env pentest --body "$username"
printf %s "$password" | gh secret set MANTA_ADMIN_PASSWORD --env pentest
```

The commands print the login once, so store it in a password manager: GitHub does not show a secret again.
The environment must exist, which it does after the first deployment to the VM, or after you create it under **Settings > Environments**.

Then deploy with `reset_data` and `reset_accounts` ticked.
Keycloak creates the user only when it starts on an empty database, so the new login needs a deployment that deletes the instance's data and its accounts first.
Without the two inputs the deployment succeeds and `manta-admin` can still sign in.
To rotate the login, set both secrets again and deploy with `reset_data` and `reset_accounts` again.

A new instance needs no reset: set both secrets before its first deployment, as [Deploying a new instance](#deploying-a-new-instance) describes.

## The release instance

The VM `app` is the release instance: the one that others rely on.
Its release branches are the branches named `release/mvp-beta-` and a name of your choice, such as `release/mvp-beta-A` for the first release and `release/mvp-beta-B` for the second.
The Deploy workflow treats `app` differently from every other VM in two ways:

- It deploys to `app` only commits that are on a release branch.
  The preflight stops the run, before anything is built, when the commit of `ref` is on none of them.
  A commit of a feature branch therefore cannot reach `app` through a wrong `ref` input, and neither can a commit that `main` got after the newest release branch started.
  A run with `dry_run` ticked checks the same.
- After a successful deployment, it tags the deployed commit with `mvp-beta`, a dot, and the next free number: `mvp-beta.1`, `mvp-beta.2`, and so on.
  The numbers continue from one release branch to the next, so `app` has one list of tags.
  A commit that already has such a tag gets no second one.

To deploy, run the workflow with `vm_name` set to `app` and `ref` set to a release branch (in most cases, you'll also want to enable `reset_data`).
To roll back, set `ref` to the tag of an earlier deployment, which you find in the list of tags:

```bash
git fetch origin --tags
git tag --list 'mvp-beta.*' --sort=-version:refname
```

The preflight looks at the commit and not at the name in `ref`, so a tag passes as long as its commit is on a release branch.

The VM name and the start of the branch names are set in [`deploy.yml`](https://github.com/manta-plan/manta/blob/main/.github/workflows/deploy.yml), as `RELEASE_BRANCH_PREFIX`.

### Getting a change onto the release instance

Every change goes into `main` as usual, and a release starts from `main`.
To release the commits that `main` has, create a release branch from it, **test the tour and all main features on the staging environment**, then deploy that branch to `app`:

```bash
git fetch origin
git push origin origin/main:refs/heads/release/mvp-beta-<name>
```

The name can be anything without a slash.

A fix that cannot wait goes into `main` first too, and reaches `app` with a new release branch, together with everything else that `main` got since the last one.
When `main` has changes that are not ready for `app`, cherry-pick the fix onto the newest release branch instead, and open a PR into that branch:

```bash
git fetch origin
git switch -c <branch of the fix> origin/release/mvp-beta-<name>
git cherry-pick -x <commit on main>
git push origin <branch of the fix>
```

## The staging instance

The VM `staging` follows the release branches: [`deploy-staging.yml`](https://github.com/manta-plan/manta/blob/main/.github/workflows/deploy-staging.yml) runs the Deploy workflow on every push to a branch named `release/mvp-beta-*` and deploys the pushed commit to `staging.manta-plan.org`.
Creating a release branch is such a push, so a new release branch reaches `staging` by itself, and reaches `app` only when someone deploys it there.

The workflow file fixes five inputs:

| Input            | Value            |
| ---------------- | ---------------- |
| `gcp_project`    | `manta-mvp-beta` |
| `gcp_zone`       | `us-central1-b`  |
| `machine_type`   | `c4-highmem-4`   |
| `reset_data`     | ticked           |
| `reset_accounts` | ticked           |

`staging` therefore does not follow the repository variables for the project, the zone, and the machine type.
Each of these deployments also deletes the data and the accounts of `staging` first, as [Resetting an instance](#resetting-an-instance) describes, so every release is tested on an instance that starts as a new one does.
After such a deployment only the admin login can sign in.
The accounts of the user sheet come back with the next hourly run of the [user sync](https://github.com/manta-plan/manta/blob/main/tools/user-sync/README.md) when `staging` is in `USER_SYNC_INSTANCES`, or when you run the user sync by hand.
A deployment to `staging` that you start with the Deploy form resets only what you tick there.

Every other input keeps its default.
To change one of the five, or the branches, edit the file.
A push runs the workflow file of the pushed branch, so a change of the file takes effect on the release branches that start after it is on `main`.
Deployments to the VM queue rather than overlap.

## Monitoring

A new VM sends its logs and metrics to Google Cloud, where you read them in **Logs Explorer** and **Metrics Explorer** of the hosting project.
The deployment sets this up on the VM, so a new instance needs no further step.
The table below shows what a VM sends and where to find it.

| What                                               | Collected by                                         | Where to find it                                           |
| -------------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------- |
| CPU, memory, disk, and processes of the VM         | the Ops Agent                                        | the VM's **Observability** tab, and Metrics Explorer       |
| Memory and CPU of each container                   | cAdvisor, which the Ops Agent reads every 10 seconds | Metrics Explorer, as PromQL                                |
| The output of each container, and the VM's journal | Docker's `journald` log driver, and the Ops Agent    | Logs Explorer, and `journalctl` or `docker logs` on the VM |

Each service of the stack is a container, and so is each user's datarecord session and each block of a playbook run.
A playbook run has no container of its own: the process that runs its steps one after the other is part of `playbook-worker`.

### Prepare a project

A VM sends logs and metrics as a service account of its hosting project, `manta-vm-monitoring`, which may write logs and metrics and nothing else.
Every project that hosts a VM needs that service account once, before the first deployment that creates a VM there.
The Deploy workflow may not create service accounts or grant roles, so someone who administers IAM in the project runs these commands, with their own `gcloud` login:

```bash
project=<project>
deployer=<deploy identity>
account="manta-vm-monitoring@$project.iam.gserviceaccount.com"

gcloud iam service-accounts create manta-vm-monitoring --project "$project" \
  --display-name "Manta VM logs and metrics"
gcloud projects add-iam-policy-binding "$project" --condition=None \
  --member "serviceAccount:$account" --role roles/logging.logWriter
gcloud projects add-iam-policy-binding "$project" --condition=None \
  --member "serviceAccount:$account" --role roles/monitoring.metricWriter
gcloud iam service-accounts add-iam-policy-binding "$account" --project "$project" \
  --member "serviceAccount:$deployer" --role roles/iam.serviceAccountUser
```

`<project>` is the ID of the hosting project, the `gcp_project` of a deployment.
`<deploy identity>` is the service account the workflow runs as, the value of the repository variable `GCP_SERVICE_ACCOUNT`.
It can belong to another project than the one it deploys to.

The first command creates the service account.
The next two let it write logs and metrics in the project.
The last one lets the deploy identity create VMs that run as it, and gives the deploy identity no other right.
If a grant answers that the service account does not exist, Google Cloud has not finished creating it: run the grant again after a few seconds.
The three grants are safe to repeat, and the first command only reports that the service account already exists.

Until a project is prepared, the preflight of a deployment that creates a VM there fails with a message that points to this section.

### Open the logs and metrics

The three pages below are in the Google Cloud console, at these addresses with `<project>`, `<zone>`, and `<vm_name>` replaced:

- Logs Explorer contains the logs of every VM in the project: `https://console.cloud.google.com/logs/query?project=<project>`
- Metrics Explorer contains the metrics of every VM and of every container: `https://console.cloud.google.com/monitoring/metrics-explorer?project=<project>`
- The **Observability** tab of a VM has charts of its CPU, memory, and disk: `https://console.cloud.google.com/compute/instancesDetail/zones/<zone>/instances/<vm_name>?project=<project>&tab=monitoring`

Your Google account needs the roles `roles/logging.viewer` and `roles/monitoring.viewer` in the project, or a role that includes them.

On the VM itself, the journal has the same logs, also when Google Cloud is out of reach:

```bash
journalctl CONTAINER_NAME=manta-backend-1 --since "10 minutes ago"
```

### Find a container

A container is identified by its name and its labels, in metrics and in logs alike.
The table below shows them for each kind of container.

| Container            | Name                                | Labels of a metric                                                            | Fields of a log entry                                                     |
| -------------------- | ----------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| A service            | `manta-<service>-1`                 | `container_label_com_docker_compose_service`                                  | `jsonPayload.COM_DOCKER_COMPOSE_SERVICE`                                  |
| A datarecord session | `datarecord-session-<uuid>`         | `container_label_manta_datarecord_session_user`, `…_project`, and `…_session` | `jsonPayload.MANTA_DATARECORD_SESSION_USER`, `…_PROJECT`, and `…_SESSION` |
| A block              | the name of its flow run in Prefect | `container_label_io_prefect_flow_run_id` and `…_name`                         | `jsonPayload.IO_PREFECT_FLOW_RUN_ID` and `…_NAME`                         |

In Metrics Explorer, switch to PromQL.
This query gives the highest memory each datarecord session used in the last hour:

```promql
max by (name) (max_over_time(container_memory_working_set_bytes{name=~"datarecord-session-.+"}[1h]))
```

Replace the filter with `container_label_io_prefect_flow_run_id!=""` for the blocks, or with `container_label_com_docker_compose_service!=""` for the services.
`container_memory_working_set_bytes` is a container's memory use minus the file cache it has not read recently, which the kernel frees first.
It is the best estimate of the memory a container needs, and the number to compare with a memory limit.
The other metrics are `container_memory_rss`, `container_memory_cache`, `container_memory_max_usage_bytes`, `container_spec_memory_limit_bytes`, `container_cpu_usage_seconds_total`, `container_oom_events_total`, `container_start_time_seconds`, and `container_last_seen`.
The last two bracket how long a block's container lived; the duration of the playbook run itself is in Prefect.

In Logs Explorer, a container's entries have its name in `jsonPayload.CONTAINER_NAME` and the line it printed in `jsonPayload.MESSAGE`:

```text
jsonPayload.CONTAINER_NAME="manta-backend-1"
```

The logs of a block outlive its container, which Docker removes when the block ends.
Do not filter a container's entries by severity: Docker marks every line a container prints to stderr as an error, and the Python services print their whole log there.
The kernel reports a container it killed for running out of memory in the same journal, under `jsonPayload._TRANSPORT="kernel"`.

Anyone who may read logs in the project can read the output of every container, which includes the backend's and Keycloak's.

### Count how the instance is used

The backend writes one log line for each use of the app that we count, e.g. `usage event=login kind=guest`.
A line contains the event and at most one field, but no username, user ID, IP address, or ID or name of a project or a run.
The table below lists the events.

| Event             | Counts                                                               | Field                                 |
| ----------------- | -------------------------------------------------------------------- | ------------------------------------- |
| `login_page_view` | each time the login page, which only a signed-out visitor sees, asks the backend for its configuration |                                       |
| `login`           | each successful login                                                | `kind`: `user` or `guest`             |
| `login_failed`    | each login that Keycloak refused for a wrong username or password    |                                       |
| `run_created`     | each run that starts                                                 | `playbook`: the ID of the playbook    |
| `chat_message`    | each message to the AI chat that the backend accepts                 |                                       |
| `mcp_tool_call`   | each tool call of an outside AI assistant that runs                  | `tool`: the name of the tool          |
| `feedback`        | each feedback message that is stored                                 | `category`: the category the user set |

The login page asks for its configuration when it loads, and again when the browser comes back online while the page is open.
So `login_page_view` counts requests, not people: a reload counts again, and so does a bot that loads the page.
A user whose session is still open does not load the login page, so their visit is not counted there.

On the VM, this command counts each event since a given time, in the time zone of the VM:

```bash
journalctl CONTAINER_NAME=manta-backend-1 --since "2026-12-16 16:00" -o cat | grep -o 'usage event=.*' | sort | uniq -c
```

In Logs Explorer, the query `jsonPayload.MESSAGE:"usage event="` finds the same lines.

The number of users is counted from the database and not from the log.
The `users` table has the time of each user's last sign-in (`last_login_at`), and the time they last signed in or their open session last got new tokens (`last_seen_at`).
On the VM, this command counts the users who signed in and the users who were active since a given time, guests apart from the others:

```bash
docker exec manta-postgres-1 psql -U dev -d manta -c "
SELECT username LIKE 'guest-%' AS guest,
       count(*) FILTER (WHERE last_login_at >= t) AS signed_in,
       count(*) FILTER (WHERE last_seen_at >= t) AS active
FROM users, (SELECT timestamptz '2026-12-16 16:00+01' AS t) since
GROUP BY 1;"
```

Each user has one row with their latest times, so the count for a period that has ended cannot be read later: note it down when the period ends.
The app asks for new tokens when a request finds its access token about to expire, so `last_seen_at` is at most one access token lifetime, an hour in our realm, behind the user's last request.

A new event is one call of `record_usage` in `backend/src/manta/usage.py`, and a row in the table above.
Its fields must stay free of anything that identifies a user, because the privacy notice (`frontend/src/features/legal/privacy-policy.md`) says that these counts do not.

### Add monitoring to an existing VM

A VM created before the monitoring setup has no service account, so a deployment sets up no monitoring on it, and the workflow shows a warning.
To add it, stop the VM, give it the service account, start it, and deploy again:

```bash
gcloud compute instances stop <vm_name> --zone <zone> --project <project>
gcloud compute instances set-service-account <vm_name> --zone <zone> --project <project> \
  --service-account manta-vm-monitoring@<project>.iam.gserviceaccount.com \
  --scopes logging-write,monitoring-write
gcloud compute instances start <vm_name> --zone <zone> --project <project>
```

The instance is down while the VM is stopped, and its address and data stay as they are.

## AI chat

The AI chat is off on an instance unless its [instance setting](#instance-settings) `CHAT_ENABLED` is `true`.
On a VM, the backend calls Vertex AI as the service account of the VM, so the chat needs no API key.
The chat does not run on a local stack, so to try a change to the chat, deploy its branch with `ref` to a VM in a project that has Vertex AI access, such as `manta-dev`.
To turn the chat on for an instance:

1. Enable the Vertex AI API in the hosting project.
   Someone who administers the project runs this once:

    ```bash
    gcloud services enable aiplatform.googleapis.com --project <project>
    ```

2. Grant the service account of the VM the role `roles/aiplatform.user` in the hosting project.
   Someone who administers IAM in the project runs this once:

    ```bash
    gcloud projects add-iam-policy-binding <project> --condition=None \
      --member "serviceAccount:manta-vm-monitoring@<project>.iam.gserviceaccount.com" \
      --role roles/aiplatform.user
    ```

3. Set the chat settings as variables on the VM's environment, because none of them is a secret.
   Set `CHAT_ENABLED` to `true`.
   For the values of `CHAT_BASE_URL`, `CHAT_MODEL`, `CHAT_EMBED_BASE_URL`, `CHAT_EMBED_MODEL`, and `CHAT_EMBED_API` on a GCP VM, see [AI chat](https://github.com/manta-plan/manta/blob/main/docker/README.md#ai-chat) in `docker/README.md`.
4. Deploy.
   Every deployment of an instance that has the chat on also updates the docs index of the chat from the `docs/` folder of the deployed commit, and tries to update it from the PyPSA documentation, which the VM downloads from `https://docs.pypsa.org`.
   If that download fails, the deployment warns and the index keeps the PyPSA pages it had, as [Chat docs index](https://github.com/manta-plan/manta/blob/main/docker/README.md#chat-docs-index) in `docker/README.md` describes.

The calls to Vertex AI also need the access scope `cloud-platform` on the VM, which every VM that the workflow creates has.

## MCP server

The MCP server lets users connect their own AI assistant to the instance.
It is off unless the [instance setting](#instance-settings) `MCP_ENABLED` is `true`, and it does not depend on `CHAT_ENABLED`.
Before you turn it on, check that the privacy policy covers it, because a user's assistant sends what it reads to a provider of the user's choice.

`MCP_CALLS_PER_MINUTE` is the number of tool calls that one user may make per minute, 60 by default.
`MCP_MAX_CONCURRENT` is the number of tool calls that the instance runs at once, 4 by default.
A change to any of these settings takes effect with the next deployment.
Turning the server off keeps the tokens, so those that have not expired work again when it is back on.

`MCP_OAUTH_RESOURCE_URL` lets users sign in from their assistant through Keycloak, in addition to the personal tokens.
Its value is the public address of the MCP server with no slash at the end, such as `https://app.example.org/v1/mcp`.
Each start of the stack then creates or updates the Keycloak client `manta-mcp`, and disables it again when the setting is empty.
If that step fails, the deployment goes on and the log of the `keycloak` container has a line that starts with `WARNING:`.

!!! warning "Leave `MCP_OAUTH_RESOURCE_URL` unset on a deployed instance"

    Signing in cannot work there yet: Keycloak is not reachable from outside the VM, runs in development mode, and names `localhost` as its own address.
    [Issue #331](https://github.com/manta-plan/manta/issues/331) tracks the work.
    Until then, users connect with a personal token.

## Summary

This is still a prototype: one VM, no backups, and development credentials.
A proper deployment with Terraform and the like is on the way.
