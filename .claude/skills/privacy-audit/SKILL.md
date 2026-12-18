---
# SPDX-FileCopyrightText: Manta contributors
# SPDX-License-Identifier: CC-BY-4.0
name: privacy-audit
description: Audit Manta for third-party services that receive personal data, and write or refresh the GDPR third-party services report that feeds the hoster's privacy policy, processing register (Art. 30 GDPR) and list of data processing agreements. Use it to update the Privacy Policy or whenever someone asks which external services, processors or CDNs Manta talks to, where user data or visitor IP addresses go, what a provider's DPA or terms demand of the hoster, even if they never say "audit", "GDPR" or "report" (also for German Verarbeitungsverzeichnis, AV-Vertrag, Datenschutzerklärung).
---

# Privacy audit of Manta's third-party services

The audit answers one question for the organisation that hosts Manta (the hoster): which outside companies receive data from Manta, which data, for what purpose, how far the integration has shipped, and under which contract.
Its result is a report that a data protection contact can turn into a privacy policy and register entries, and that maintainers can act on.

The report records findings and suggests solutions.
It makes no decisions, because the decisions belong to the hoster's legal and project roles, and an audit that decides for them is an audit nobody can sign off.

## Ground rules

- **Address the hoster, not a named organisation.**
  Manta is open source and anyone may host it.
  Name the current hoster in one place only, the scan basis row "Hosting operator", and write every duty as a duty of "the hoster".
- **Keep the report out of the repository.**
  The repository is public, and the report holds deployment facts such as regions and how accounts are provisioned.
  Ask the user for a folder outside the repository unless the prompt gives one.
  Never commit or push the report, and post it only when the user asks.
- **Keep deployment identifiers out of the report.**
  The report usually ends up attached to a public issue.
  Zones, regions and environment names are findings and stay.
  Cloud project IDs, IP addresses, secret values and account emails are not findings: leave them out of the report, commits, issues and this skill.
- **Pin every code link to one commit**, as `https://github.com/manta-plan/manta/blob/<full-sha>/<path>#L<n>`, so the report stays true when the code moves on and works as an issue attachment.
- **Separate what you saw from what you inferred.**
  A fact from code, a GitHub setting or a page you read is a finding.
  A conclusion drawn from a package or a partial page carries a note that says how it was reached and what was not checked.
- **Write plain English.**
  Load the [prose-writing skill](../prose-writing/SKILL.md) before writing.
  Use active voice and one idea per sentence, use no em dashes, and gloss each term in the report's definitions.

If the user gives an earlier report, follow [Refresh](#refresh) on top of the full audit.

## Full audit

### 1. Fix the scan basis

Ask the user which commits to scan, unless the prompt names them.
The default is `origin/main` alone.
The user may add branches, tags or commit SHAs.
Each one is either labelled, such as "live on app" or "test instance", or a branch not merged into `main`, because the status values cover only these cases.
For each labelled commit, also ask for the GitHub environment of its instance, as `gh api repos/{owner}/{repo}/environments --jq '.environments[].name'` lists them.
Ask rather than guess what an instance runs, because neither the repository nor GitHub's records show it reliably.
A branch that runs on a test instance is covered only if the user names it.

Fetch, then resolve each commit to its full SHA, a remote branch as `origin/<branch>`:

```bash
git fetch --all --prune
MAIN_SHA=$(git rev-parse origin/main)
git rev-parse --verify '<branch, tag or SHA>^{commit}'
```

Record each commit with its label and environment, and the time the report is created (with time zone).
Every later step reads only these commits, never the working tree or another branch.
A shell variable does not outlive one command run, so set `MAIN_SHA` to the recorded SHA in every command that uses it.

### 2. Scan the code

Follow [references/scan-checklist.md](references/scan-checklist.md): grep the hostnames, grep the SDK keywords, then read every hit.
For each hit, settle four things before it becomes a row:

1. **Who sends the data**: the user's browser, the server, or a GitHub runner.
   Browser-side requests send the visitor's IP address before any consent, which is the finding that matters most under German case law.
2. **Which data**: name the categories, such as IP address, user agent, chat text, usernames or passwords.
3. **What the code does with the provider**: the purpose, in one sentence.
4. **Whether it is user data at all**: development tooling and team notifications go into the internal table.

Check what the checklist lists as hidden fetches, secrets and the docs site.
A library, a container image, a secret or a docs theme can contact a third party that no URL in the repository names.
When logs go to a third party, read the logging setup to see whether they hold visitor IP addresses or usernames (access logs, proxy headers), and say so in the row.
Also check what the app shows its users: whether it links a privacy notice and a legal notice.
The app is in English, so look for a "Legal" or "Privacy" link, not "Impressum".

### 3. Scan the deployment

The repository alone does not say where data lives.
Read the branches and the GitHub settings as the checklist describes:

- which services each other named commit adds (diff it against its merge base with `main`, added lines only),
- which services only exist in the dev stack,
- the repository variables,
- the zone of each environment, and which instances scheduled workflows act on,
- recent runs of the deploy and sync workflows.

### 4. Verify

- Check that every code link resolves at the pinned commit.
- Request every external link and record redirects.
  A redirect can change a finding, as when a provider merges two DPAs.
- Send `web-fetch` agents, in parallel, to read the DPAs and terms.
  Ask each agent precise questions with short verbatim quotes: the role of the provider (processor or controller), the contracting entity for EEA customers, data location and retention, and **every duty the terms place on the hoster**, such as API keys, attribution, usage limits, consent or AI disclosure.
  Ask the agent to say which parts it read verbatim and which came from a summary.
- When an agent cannot read a page, mark the gap in a table note instead of guessing.
- Attach a date only to the clause it belongs to.
  Terms often phase in one clause by date while another applies already; quote the clause number with the duty.

### 5. Write the report

Follow [references/report-template.md](references/report-template.md) for the structure, the column texts and the status values.
Copy [references/definitions.md](references/definitions.md) into the two definition blocks, and adjust only the rows that name a finding ID.
Name the file `<YYYY-MM-DD>_manta-third-party-services-report.md`.

### 6. Review every claim

The writer of a report reads its own claims as settled.
Before handover, sort every claim in the report into three kinds, and give each kind to its own fresh `reviewer` agent, in parallel.
Each agent gets its list, the pinned commit and the report path, but not your reasoning, and answers per claim, with a file and line or a quoted clause, whether the claim holds, is too broad, or is wrong.

1. **Code claims**: Location, sender and Data sent.
   These rarely fail, and step 4 already checked that the links resolve.
   Ask the agent to confirm that each linked line does what the row says, and that the data categories match what the code actually sends.
2. **Terms claims**: Role, Third country, transfer basis, and every duty or date in a row, a note or a suggestion.
   Duties and dates fail most often when a run reads a summary instead of the terms, or carries a date over from a neighbouring clause.
   Ask the agent to compare each claim with the clause it rests on, and to flag every duty or date without a clause number and every cell based on a summary rather than verbatim text.
3. **Absence and scope claims**: rows in "Checked and not found", phrases such as "no", "none", "disabled", "off", "hidden", "not sent" or "only after sign-in", and scope words such as "every visitor", "every viewer" or "all users".
   These fail most often, because one grep that finds nothing reads as proof, and one path through the code reads as the only path.
   Ask the agent to re-read the code, settings and upstream defaults behind each claim, and to look for paths you did not name, such as an import, a share or a second renderer that reaches the same data.

Fix the report for every claim that does not hold, and keep the reviewer's evidence in the table note of the row.
A reviewer is independent of your reasoning, not of your blind spots: a service nobody looked for stays missing, which is why the checklist, not the review, decides what gets looked at.

### 7. Check before handing over

Run the checker with the hoster's name, each short form of it, and every deployment identifier the repository knows: the values of the repository variables that name projects, service accounts, identity providers and sheets, the project and sheet ID of each instance in `USER_SYNC_INSTANCES`, and the project IDs written into the workflow files at `MAIN_SHA`.
Fix every line it prints:

```bash
MAIN_SHA=<recorded full SHA>
ids=$(set -o pipefail; { gh variable list --json name,value --jq '.[] | (select(.name | test("PROJECT|SERVICE_ACCOUNT|WIF|SHEET_ID")) | .value), (select(.name == "USER_SYNC_INSTANCES") | .value | fromjson | .[] | .gcp_project, (.sheet_id // empty))' &&
  git grep -hoP 'gcp_project:\s*\K[a-z][a-z0-9-]{4,}' "${MAIN_SHA:?}" -- .github/workflows; } | sort -u) &&
python3 .claude/skills/privacy-audit/scripts/check_report.py <report> --hoster '<name>' --hoster '<short form>' \
  $(sed -n 's/^./--forbid=&/p' <<<"$ids")
```

It checks em dashes, the hoster's name, deployment identifiers, pinned links, table cells, two-sentence suggestions and the collapsible blocks.
The command stops before the checker runs when `gh` fails, when `MAIN_SHA` is unset, or when the workflow files at `MAIN_SHA` name no project, so a partial list never reaches the checker.
The checker also refuses to run without a `--forbid`.
Then check what a script cannot: every link or cell marked "unread", "unverified" or "unclear" appears in a suggestion that asks the data protection contact to close it.

In the chat, hand over the path, the most serious findings, and what stays unverified.
Do not repeat the report.

## Refresh

Read the earlier report first, and treat its findings as claims to check, not as facts.

- Keep every finding ID and suggestion ID.
  A new service gets the next free number, and a number is never reused.
- A service that is gone keeps its row once more, with the status "Removed" and the commit where it went, so the register can be updated.
- Re-run every step of the full audit against the new commits.
  The earlier report saves reading time, not checking.
- Add a "Previous report" row to the scan basis with the earlier file name, its `main` commit and each commit it labelled, with the label.
- Add the section "Changes since the previous report" after the summary, as the template shows: one row per new row, removed row, changed status, changed terms or corrected claim.
  The report travels without the chat, and the data protection contact updates the register from this table.
  A status that changes only because the scan basis labels different commits gets the Change value `Basis`, not `Status`, so the reader can tell a new label from a change in the code.
- In the chat, name only the most serious changes.
