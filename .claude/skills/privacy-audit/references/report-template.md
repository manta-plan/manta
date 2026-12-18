<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Report template

Keep the sections in this order.
The reader meets the findings first and the reference material later, and the suggestions close the report because they are what someone has to act on.
Text in `<angle brackets>` is filled in.
Everything else is copied as written.

````markdown
# Third-party services in Manta: privacy findings

External services that receive data from Manta, as input for the privacy policy and the processing register (Art. 30 GDPR).
Manta is open source. Each hoster is the controller of its own instances. Every hoster inherits the third-party terms built into the code.
Not legal advice: the role of each provider (processor or independent controller, see the legal terms under [Notes](#notes)) is not assessed.

> [!NOTE]
> Prepared with AI assistance (Claude Code).

| Scan basis | Value |
| --- | --- |
| Created | <YYYY-MM-DD HH:MM TZ> |
| `main` | [`<short-sha>`](https://github.com/manta-plan/manta/commit/<full-sha>). All code links point to this commit |
| <label the user gave, such as "Live on app.manta-plan.org"> | [`<short-sha>`](https://github.com/manta-plan/manta/commit/<full-sha>) from `<branch, tag or SHA the user named>`, environment `<environment the user named>`. For a branch not merged into `main`, new services come from the lines it adds, and statuses from the whole commit. <one row per named commit other than `main`> |
| Deployments | Not verified. This report describes the commits named above, not what runs on any instance |
| GitHub settings | <which repository and environment variables were read> |
| Hosting operator | Currently <hoster>, on <cloud>. <planned changes, if the user named any> |
| Links checked | <date>: <result of the code-link and external-link checks> |
| Previous report | <only in a refresh, leave the row out of a first report>: `<file name>`, `main` [`<short-sha>`](https://github.com/manta-plan/manta/commit/<full-sha>), <each commit it labelled, as label: `<short-sha>`, or "no labelled commits"> |

## Summary

<4 to 7 bullets, most serious first. Each bullet states a finding and cites its IDs. The last bullet says what was looked for and not found.>

## Changes since the previous report

<Only in a refresh. Leave the section out of a first report.>

| ID | Change | Was | Now | Why |
| --- | --- | --- | --- | --- |
| F3 | <New, Removed, Status, Basis, Terms or Corrected> | <earlier value, or "-"> | <new value> | <commit, page or check that shows it> |

## User-facing services

These receive data of the app's users. They belong in the privacy policy and the processing register.

| ID | Provider | Service | Status | Location | Purpose | Data sent | Role | Third country | Terms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| F1 | <company> | <product or endpoint> | <status values, see below> | <at most 2 pinned code links; more go into a table note> | <phrase, 8 words or fewer> | <sender>: <data categories, IP and UA abbreviated><sup>N1</sup> | <Processor, Controller or Unclear> | <country, transfer basis; "Unverified" if unchecked> | <[DPA or privacy policy] YYYY-MM-DD; "unread" if unread> |

## Internal services

These receive no data of the app's users. Data of team members and development data belong in the internal processing register.

<same table>

## Checked and not found

<bullets: what was searched for and is absent, such as analytics, error tracking, Google Fonts, social login, SMTP>

## Notes

<details>
<summary>Columns</summary>

<the columns table below>

</details>

<details>
<summary>Status values</summary>

<the status values below, with each commit labelled in the scan basis and its label>

</details>

<details>
<summary>Table notes (N1 to N<n>)</summary>

- **N1**: <how a fact was established, what was not verified, dates of terms read>

</details>

<details>
<summary>Legal terms</summary>

<from definitions.md>

</details>

<details>
<summary>Technical terms</summary>

<from definitions.md>

</details>

## Suggestions

| ID | Addressed to | Related | Suggestion |
| --- | --- | --- | --- |
| S1 | <roles> | <finding IDs> | <Sentence one records the finding.> <Sentence two names the options; then recommends one.> |
| S<n> | Deployment maintainers | <IDs of the rows with a deployed status; this row only when a commit is labelled live or test> | The statuses "Deployed (app)" and "Deployed (test)" rest only on the commits labelled live or test in the scan basis (<label: `<short-sha>` for each>), and this report does not verify what runs on any instance. The deployment maintainers can confirm these commits against the running instances or name the commits that run there; confirming them is recommended before the privacy policy relies on a status, because a wrong commit moves a service between "Built" and a deployed status. |
| S<n> | Deployment maintainers | <IDs of the rows with the status "Built"; this row only when no commit is labelled live or test> | No commit in the scan basis is labelled live or test, so no status goes beyond "Built" and this report does not show what runs on any instance. The deployment maintainers can name the commits that run on each instance; naming them is recommended before the privacy policy relies on a status, because a service with the status "Built" may already run on an instance. |
````

## Columns block

| Column | Meaning |
| --- | --- |
| ID | Finding code, referenced by the summary and the suggestions. |
| Provider | The company that receives the data. |
| Service | The product or endpoint of that provider. |
| Status | How far the integration has reached. See the status values block below. |
| Location | At most two files that integrate the service, or the branches if it exists only on a feature branch. Further files are in the table note. |
| Purpose | Why Manta uses the service, in a short phrase. |
| Data sent | Who sends the data (browser, server, runner, team, developer or GitHub), then the data categories. IP and UA are defined under technical terms. |
| Role | The provider's role as its own terms state it: processor, controller, or unclear where the terms say nothing or were not read. |
| Third country | The country outside the EEA where the data goes, and the transfer basis if the terms name one. "Unverified" marks a country or basis that was not checked. |
| Terms | The provider's DPA, or its privacy policy if it has no DPA, with the date of the version read. "Unread" marks a link whose text was not reviewed. |

## Status values

Status lists the states of the scanned commits that contain the integration, such as "Deployed (app), Deployed (test)".
The two deployed states exist only for commits labelled live or test in the scan basis.
Explain them with the facts of the scan: the label, commit and environment of each, and the zone of that environment.

- **Deployed (app)**: in a commit labelled in the scan basis as live on the instance for real users.
  A scheduled workflow runs from `main` even when it acts on that instance.
- **Deployed (test)**: in a commit labelled in the scan basis as running on an internal test instance.
  Testers can still enter personal data.
- **Built**: in `main`, but in no commit labelled live or test.
- **Feature branch**: only on a named branch that is not merged into `main`.
  It can still change or be dropped.
- **In use**: internal tooling attached to the repository or the team, not to an instance.
- **Removed**: only in a refresh, for a service that is gone since the previous report.
  Name the commit.

## Suggestions

- Address each suggestion to a role, never to a person: deployment maintainers, frontend maintainers, chat feature maintainers, the project lead, or the data protection contact.
- Sentence one records the finding with its evidence.
  Sentence two names the realistic options and ends, after a semicolon, with the recommendation and its reason.
  Write "US", not "U.S.", because the checker reads the dot of "U.S." before a capital as the end of a sentence.
- Check every option against the provider's terms before suggesting it.
  For example, CARTO's basemap terms forbid a server-side tile proxy.
- Say when a suggestion applies to every hoster of the code.
- End with one suggestion that lists what stays unverified and who should close it.
