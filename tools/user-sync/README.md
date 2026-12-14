<!--
SPDX-FileCopyrightText: Manta contributors

SPDX-License-Identifier: Apache-2.0
-->

# user-sync

Manta has no sign-up page, so each account is created in Keycloak.
The user sync keeps the accounts of a deployed instance in step with a list of users in a Google Sheet.
It runs as a GitHub Actions workflow, [`user-sync.yml`](../../.github/workflows/user-sync.yml).
The instance gets no extra service or published port: each run starts one container on the VM, which Docker removes when the run ends.

> [!IMPORTANT]
> This folder is for the Manta core team, like the [internal test deployment](../../docs/contributing/test-deployment.md) that it serves.

## How a run works

1. The GitHub runner reads the sheet through the Google Sheets API, with read-only access ([`read_sheet.py`](read_sheet.py)).
2. The runner checks every row.
   When a row is faulty, the run stops here: it opens no connection to the VM and changes nothing.
3. The runner sends the rows to the VM over SSH, as the identity that deploys the instance.
4. On the VM, [`apply-on-vm.sh`](apply-on-vm.sh) starts a container from the backend's image on the network of the stack.
   Keycloak publishes no port on a deployed instance, so the container reaches it by its service name.
5. In the container, [`apply.py`](apply.py) checks the rows again, compares them with the accounts in Keycloak, and applies the differences through Keycloak's Admin API.
6. The workflow run is red when a row or an account needs your attention (see [Reading a run](#reading-a-run)).

[`sync_rules.py`](sync_rules.py) contains the rules that both scripts share: which rows are accepted, and which changes a sheet leads to.
The scripts import nothing from the backend's code.
`apply.py` uses the `python-keycloak` package that the backend's image already contains.

## The sheet

The first row of the sheet is a header.
The sync uses the columns `username`, `password`, and `status`, in any order, and ignores every other column.
It reads the sheet (tab) named `Users`, or the first sheet when the spreadsheet has no `Users` sheet.

> [!WARNING]
> Anyone who can open the sheet can read every password.
> Share it only with the people who manage the accounts and with the service account that reads it.
> Keep personal data such as an email address out of the sheet: a column with a number can link a row to a sign-up list that is kept elsewhere.

| Column | Contents |
| --- | --- |
| `username` | 3 to 64 characters from `a-z`, `0-9`, `.`, `_`, and `-`, such as `beta-0042`. It starts with a letter or a digit, and a `.` is neither at the end nor next to another `.`. |
| `password` | The password of the account. A row with the status `disabled` may leave it empty. |
| `status` | `active`, `disabled`, or `reset-password`. |

The sync ignores an empty row, and it ignores capital letters and surrounding spaces in the header, the username, and the status.
It takes a password as the sheet displays it, spaces included.
Two rows with the same username are faulty rows.

The table below shows what a run does for each status.

| Status | The account does not exist | The account exists |
| --- | --- | --- |
| `active` | The run creates the account with the password in the row. | The run enables the account if it is disabled, and keeps its password. |
| `disabled` | The run does nothing. | The run disables the account. |
| `reset-password` | The run creates the account with the password in the row. | The run sets the password in the row, on every run, and enables the account. |

A run sets a password only when it creates an account or when the status is `reset-password`.
So an edit to the password of an `active` row changes nothing, which protects an existing account from a typo or a sort that moves the password column.
To change a password, write the new one, set the status to `reset-password`, wait for a run, and set the status back to `active`.

The sync reads each cell as the text that the sheet displays, so a password of digits keeps its leading zeros when the sheet shows them.
Format the password column as plain text.

The realm requires an email for every user, so each account gets `<username>@beta.manta.invalid`.
No mail can reach a `.invalid` domain.

## What a run leaves alone

A run changes only the accounts that the sync created, which are the members of the Keycloak group `sheet-managed`.
The admin user, guests, and accounts made by hand are outside that group.
When a row has the username of such an account, the run reports the row in the journal of the VM and applies the other rows.
Give that row another username.

A run never deletes an account, so deleting a row from the sheet leaves the account's access as it was.
When a managed account has no row, the run reports the account and leaves it enabled or disabled.
To take access away, keep the row and set its status to `disabled`.

A run that would disable more than 5 accounts and more than a tenth of the enabled managed accounts changes nothing.
A sheet whose status column was sorted or filled with `disabled` by mistake looks like that.
When the sheet is right, run the workflow once by hand with `allow_mass_disable`.

When Keycloak refuses one change, such as a password that the realm's password policy rejects, the run logs the username and Keycloak's reason in the journal of the VM, and applies the other changes.
The next run tries the refused change again.
A disabled account whose new password Keycloak refused stays disabled until a run sets the password.

## Setting it up

Someone who administers IAM in the Google Cloud project does steps 1 to 3 once, with their own `gcloud` login.
The workflow may not create service accounts or grant roles.

1. Enable the Google Sheets API, and create a service account for reading the sheet.
   Give the account no role in the project: the sheet's own sharing list is its only access.

    ```bash
    project=<project>
    gcloud services enable sheets.googleapis.com --project "$project"
    gcloud iam service-accounts create manta-user-sheet-reader --project "$project" \
      --display-name "Reads the sheet of Manta users"
    ```

2. Let the workflow act as that account through Workload Identity Federation, as it does for the deploy identity.
   `<member>` is the `principalSet://…` member that has `roles/iam.workloadIdentityUser` on the deploy identity, which the first command prints.

    ```bash
    reader="manta-user-sheet-reader@$project.iam.gserviceaccount.com"
    gcloud iam service-accounts get-iam-policy <deploy identity>
    gcloud iam service-accounts add-iam-policy-binding "$reader" --project "$project" \
      --member "<member>" --role roles/iam.workloadIdentityUser
    ```

3. Share the sheet with the address of the service account, as **Viewer**.
4. Set the repository variables, under **Settings > Secrets and variables > Actions > Variables**.
   The sync needs no GitHub secret: the Keycloak admin login stays on the VM.

    | Variable | Value |
    | --- | --- |
    | `USER_SYNC_SHEET_SERVICE_ACCOUNT` | The address of the service account that reads the sheet. |
    | `USER_SYNC_SHEET_ID` | The id of the sheet, which is the part of its address between `/d/` and `/edit`. |
    | `USER_SYNC_INSTANCES` | The instances that the hourly run syncs, as a JSON list. Without it, no hourly run syncs anything. |

    `GCP_WIF_PROVIDER`, `GCP_SERVICE_ACCOUNT`, and `GCP_ZONE` are the variables of the Deploy workflow, and the sync uses them too.

5. Deploy a commit that contains this folder to the instance, with the Deploy workflow.
   The run on the VM uses the scripts of the deployed commit.

An entry of `USER_SYNC_INSTANCES` has the `vm_name` and the `gcp_project` of an instance.
It can also have a `zone` and a `sheet_id`, for an instance in another zone than `GCP_ZONE` or with a sheet of its own:

```json
[
  { "vm_name": "app", "gcp_project": "my-project" },
  { "vm_name": "beta", "gcp_project": "my-project", "sheet_id": "<id of another sheet>" }
]
```

The deploy identity needs the same access to every VM in the list as a deployment needs.

## Running it

The workflow runs every hour, at 17 minutes past, for each instance in `USER_SYNC_INSTANCES`.
GitHub starts a scheduled workflow some minutes late when it is busy, and can skip one, so an edit to the sheet takes up to about an hour to apply.

To run it at another time, open **Actions > User sync > Run workflow**.
The inputs are:

| Input | Meaning |
| --- | --- |
| `vm_name` | The VM name of the instance. |
| `gcp_project` | The GCP project that hosts the VM. |
| `dry_run` | When ticked, the run logs the changes and makes none. |
| `allow_mass_disable` | When ticked, the run applies a sheet that disables more than 5 accounts and more than a tenth of the enabled managed accounts. |

A run by hand uses the `zone` and the `sheet_id` of the instance's entry in `USER_SYNC_INSTANCES`, when the instance has one.
Two runs for the same VM never overlap: the second waits for the first.
A run that starts while the instance is being deployed fails, because the stack is down during a deployment.
It changes nothing, and the next hourly run applies the sheet.

A deployment with `reset_accounts` deletes the accounts, as [Resetting an instance](../../docs/contributing/test-deployment.md#resetting-an-instance) describes.
Run the sync by hand after it to create them again with the passwords in the sheet.

## Reading a run

The repository is public, so everyone can read the log of a workflow run.
For that reason the sync writes no username to that log, and it logs no password anywhere.
The log of a run has the number of changes of each kind:

```text
INFO The sheet asks for 1 accounts to create, 0 to enable, 1 to disable, and 0 passwords to set. Keycloak refused 0 of them and the run applied the others. 0 rows conflict and 0 accounts have no row. The usernames are in the journal of the VM: sudo journalctl -t manta-user-sync
```

In a dry run, the second sentence of that line is "A dry run applies none of them."
A message about a faulty row gives the number of the row in the sheet but quotes no cell.

The lines that name a user are in the journal of the VM, which only people with access to the Google Cloud project can read.
To read them, open Logs Explorer as [Monitoring](../../docs/contributing/test-deployment.md#monitoring) describes, or run `journalctl` on the VM:

```bash
sudo journalctl -t manta-user-sync --since "1 hour ago"
```

```text
INFO Applied: create 'beta-0001'
INFO Applied: disable 'beta-0002'
ERROR The managed account 'beta-0003' has no row in the sheet, so it was left as it is. Put its row back, with status disabled to turn the account off.
```

The journal has one line for each change, each row that conflicts, each managed account without a row, and each change that Keycloak refused, with Keycloak's reason.

A run is red when the sync exits with one of these codes:

| Exit code | Meaning | What to do |
| --- | --- | --- |
| 1 | The run applied what it could. A row conflicts with an unmanaged account, a managed account has no row, Keycloak refused a change, or Keycloak did not answer when the run read the accounts. | Fix the rows that the journal of the VM lists. The next run applies them. When Keycloak did not answer, follow the message in the log. |
| 2 | The run changed nothing. The sheet has a faulty row or cannot be read, the sheet disables too many accounts, the VM has no running backend, or the deployed commit has no `tools/user-sync` folder. | Follow the message in the log, then run the workflow again. |

A run is also red when a repository variable is missing or an entry of `USER_SYNC_INSTANCES` is not valid.
The **Instances** job of the run names the fault.

When a scheduled run fails, GitHub notifies the person who last changed the schedule of the workflow.

## Changing the scripts

The workflow and `read_sheet.py` come from the branch that the workflow runs from, which is `main` for a scheduled run.
`apply-on-vm.sh`, `apply.py`, and `sync_rules.py` on the VM are the ones of the commit that was last deployed there.
So a change to those three reaches an instance with its next deployment.

`read_sheet.py` prints the rows as a JSON list of `[username, password, status]` lists after a header row, and `apply.py` reads that list.
When you change that format, deploy the instances before you merge the change into the branch that the schedule runs from.

## Developing

Run the tests and the linter from this folder:

```bash
uv sync
uv run pytest
uv run ruff check .
uv run ruff format --check .
```

To try `apply.py` against the Keycloak of a [local stack](../../README.md#running-manta-locally), pipe rows into `apply-on-vm.sh`:

```bash
echo '[["username", "password", "status"], ["beta-0001", "<a password>", "active"]]' \
  | bash apply-on-vm.sh --dry-run
```

With `--dry-run`, the script logs the changes that the rows lead to and makes none of them.
On a machine without systemd, the lines that name a user go to the terminal.
The tests contain no value that looks like a real secret, because the secret scan cannot tell a fake one from a real one (see [Fake secrets in tests](../../backend/README.md#fake-secrets-in-tests)).
