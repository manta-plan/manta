<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Report template

Keep the sections in this order. The reader meets the findings first and the reference material later, and the suggestions close the report because they are what someone has to act on.
Text in `<angle brackets>` is filled in. Everything else is copied as written.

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
| Live on app.manta-plan.org | `<short-sha>` from `<ref>`, deployed <YYYY-MM-DD>, per GitHub's deployment record for the `app` environment. <whether the `app` branch differs> |
| Feature branches | the lines added on each of the <n> remote branches not merged into `main` |
| GitHub settings | <which repository and environment variables were read> |
| Hosting operator | Currently <hoster>, on <cloud>. <planned changes, if the user named any> |
| Links checked | <date>: <result of the code-link and external-link checks> |

## Summary

<4 to 7 bullets, most serious first. Each bullet states a finding and cites its IDs. The last bullet says what was looked for and not found.>

## Changes since the previous report

<Only in a refresh. Leave the section out of a first report.>

| ID | Change | Was | Now | Why |
| --- | --- | --- | --- | --- |
| F3 | <New, Removed, Status, Terms or Corrected> | <earlier value, or "-"> | <new value> | <commit, page or check that shows it> |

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

<the status values below, with the current deployment's facts>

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

Explain the two deployed states with the facts of the deployment scanned: which branch each kind of instance runs, who deploys it, and in which region it runs.

- **Deployed (app)**: in the commit that GitHub's latest deployment record shows for the instance for real users, whether a release or a hand deployment of `main` put it there. A scheduled workflow runs from `main` even when it acts on `app`.
- **Deployed (test)**: reaches only the internal test instances, which the team deploys by hand from `main` or any branch. Testers can still enter personal data.
- **Built**: in `main`, but no deployment ships it.
- **Feature branch**: only on an unmerged branch. It can still change or be dropped.
- **In use**: internal tooling attached to the repository or the team, not to an instance.
- **Removed**: only in a refresh, for a service that is gone since the previous report. Name the commit.

## Suggestions

- Address each suggestion to a role, never to a person: deployment maintainers, frontend maintainers, chat feature maintainers, the project lead, or the data protection contact.
- Sentence one records the finding with its evidence. Sentence two names the realistic options and ends, after a semicolon, with the recommendation and its reason.
- Check every option against the provider's terms before suggesting it. For example, CARTO's basemap terms forbid a server-side tile proxy.
- Say when a suggestion applies to every hoster of the code.
- End with one suggestion that lists what stays unverified and who should close it.
