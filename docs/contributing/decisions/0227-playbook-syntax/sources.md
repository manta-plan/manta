<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Playbook syntax overhaul: source survey for ADR 227

Collected 2026-12-04 from GitHub `manta-plan/manta` (via `gh`).
`origin/main` at collection time: `3901bfdb` (2026-12-04, #277).
Facts only; no repository was changed.

---

## 1. Pull requests

No PR in this set carries a GitHub label.
Directories touched are counted from each PR's file list.

### 1a. The engine stack of the new syntax (`playbook/`, `playbook-library/`)

Stack order: `main` ← manta-plan/manta#516 ← manta-plan/manta#523 ← manta-plan/manta#533 ← manta-plan/manta#547.
manta-plan/manta#381 merged first, directly into `main`.

| PR | Title | State |
| --- | --- | --- |
| manta-plan/manta#381 | feat: use github action syntax for playbooks | MERGED 2026-11-30 (merge commit `dee57eed`) |
| manta-plan/manta#516 | feat: allow mixed text+expression entries in playbooks | OPEN |
| manta-plan/manta#523 | feat: add dimension coordinate label selection to playbook steps | OPEN |
| manta-plan/manta#533 | feat: additional playbook input types | OPEN |
| manta-plan/manta#547 | Remove config defaults; update dispatch block config | OPEN |

**manta-plan/manta#381** (closes manta-plan/manta#227, manta-plan/manta#232).
Replaces `globals` with typed `inputs` (`string`, `number`, `boolean`, `choice`; `required`/`default`), `name` on a step with `id`, `when: {config, equals}` with `if: ${{ … }}`, and adds `with` (fixed block settings, or nested-playbook inputs), `inputs: inherit` on a nested `playbook` step, and a `lark`-parsed `${{ }}` expression grammar (comparisons, `&&`/`||`/`!`, literals; only `inputs.*` may be referenced).
Removes block-level revision wiring (`${steps.<id>.output}`, block `INPUTS`/`OUTPUTS`, `merge_config`, `x-manta-input`, `run_one --inputs`); `CATALOGUE_VERSION` becomes 2; `apply_settings` merges a run's per-step settings into `with` and refuses any key `with` sets.
Touches `playbook/` (40 files), `playbook-library/` (15), `backend/` (12), `runner/` (4), `docs/` (13); the backend kept the old request/response shapes and translated `if` back into `when`, answering 501 for an untranslatable `if`.
Review: `KristijanFaust-OET` approved, noting old runs are not supported and old data on deployed instances must be cleaned.
Five CodeRabbit threads remain unresolved (nested block settings in `run_service.py`, a docs example missing `time_partition.name`, corrective hints in `expressions.py`, `inputs.py`, `planner.py`); none raises a design question.
CodeQL flagged (resolved) a backtracking regex in `expressions.py`.

**manta-plan/manta#516** (closes manta-plan/manta#477).
Allows text mixed with expressions in `with` values (`seg_${{ inputs.segments }}`), adds the `format('text {0}', …)` function, and makes `&&`/`||` return an operand (GitHub Actions semantics) rather than a boolean; `if` must stay one whole expression; falsy = `false`, `0`, `''`, `null`.
Touches `playbook/` (5) and `docs/` (1) only.
Design thread: `siddharth-krishna` (approved) found `cond && a || b` hard to read and asked "Is it worth sticking so close to GitHub Actions if we can have something that's more immediately understandable?", proposing a ternary, `if(a, b, c)` or `case(...)`.
`brynpickering` agreed and said he would use `case` as the main route.
No `case()` function is on the PR head `c7e0dd00`.
Open CodeRabbit thread: NaN inputs make `||`/`if` misbehave.

**manta-plan/manta#523** (closes manta-plan/manta#522).
Adds `select: {<dim>: <member>}` on a step (and on a `playbook` step, inherited by nested steps); members are text, an integer, an expression or text-with-expressions, passed to the block as text on `RevisionRef.selection`.
`select` does not cut the data: the block gets the whole revision and reads `self.selection`.
Validation adds `dims` issues (unknown dim, conflicting nested selection) and an `inputs` issue for non-text/non-integer members.
Touches `playbook/` (19), `runner/` (2), `backend/` (1), `docs/` (2).
Open design threads, all `siddharth-krishna`: "If select doesn't cut the data, what's the difference between using select and using a normal block config setting…?"; on members being passed as text: "Can't we use richer types, and check that the type matches the type of the dimension we're selecting on?"; plus a request to rephrase a confusing passage.
A CodeRabbit "Major" thread says no shipped block read `self.selection` (e.g. `OvernightCapacityExpansion` still picks the last period); `siddharth-krishna` asked whether it is worth addressing. #533's docs state the expansion and dispatch blocks now read the selection.

**manta-plan/manta#533** (closes manta-plan/manta#528).
Adds input types `coordinate` (`dim:` names the dimension; member passed as text), `list`, and `dict` (with `properties`; entries have their own defaults; no nested `dict`).
Adds commit "Add dimension selection to playbook/blocks", so the capacity-expansion blocks and `rolling_horizon_dispatch` solve only the selected `period`, and ships a third playbook `cluster-expand-dispatch-period` with a `period: {type: coordinate, dim: period, default: 2050}` input selected on `expansion` and `dispatch`.
Touches `playbook/` (9), `playbook-library/` (12), `backend/` (2), `docs/` (1).
No review threads.

**manta-plan/manta#547** (closes manta-plan/manta#464).
Deletes the model-specific default config YAMLs (`playbook-library/.../playbooks/configs/`), moving values to block defaults or required playbook inputs; adds `add_load_shedding` and a `load_shedding` group to `rolling_horizon_dispatch` (since #645, `load_shedding` sits at `preparation.load_shedding` on `main`).
Notes that until #484 lands, all playbooks run at full time resolution because users cannot set time segments.
Touches `playbook-library/` (16), `backend/` (4), `docs/` (2).
Three unresolved CodeRabbit threads on dispatch window checks; no design questions.

### 1b. Backend/frontend "inputs and settings" stack

Stack order: `main` ← manta-plan/manta#551 ← #556 ← #561 ← #564 ← #565 ← #573 ← #575.
Tracks meta issue manta-plan/manta#488.

| PR | Title | State |
| --- | --- | --- |
| manta-plan/manta#551 | feat!: return inputs and the playbook document in the playbook detail | OPEN |
| manta-plan/manta#556 | feat!: keep inputs and step settings apart in run requests | OPEN |
| manta-plan/manta#561 | feat: return the skipped steps and resolved settings from playbook validation | OPEN |
| manta-plan/manta#564 | feat!: follow the playbook inputs and settings API in the frontend | OPEN |
| manta-plan/manta#565 | feat: set a playbook's inputs in the run form | OPEN |
| manta-plan/manta#573 | docs: describe playbook inputs in place of global settings | OPEN |
| manta-plan/manta#575 | docs: record the playbook inputs and settings decisions as ADR 488 | OPEN |

- **#551** (closes #478; `backend/` 10, `docs/` 3): `GET /v1/playbooks/{name}` returns input specs, default settings, the playbook document with nested playbooks written out, and each block's schema; the list endpoint gives each step as `{id, kind, block}`; issues carry `input_path`/`setting_path` instead of `config_path`; removes the `if`→`when` translation and its 501.
  Open thread by `brynpickering`: "do we want a separate `name` option for steps for use as nice names (as gh actions have)?" Approved by `Fakhriyramadhan25`.
- **#556** (closes #479; `backend/` 16, `playbook/` 3, `docs/` 7): run/validate requests take `inputs` and `settings` separately; both are stored verbatim in two new `runs` columns; a run may override a literal `with` value but not one set from an input expression.
  Review by `Fakhriyramadhan25` asks whether `default_settings` nested by step id (`{"plan": {"expansion": …}}`) versus run settings keyed by step path (`{"plan/expansion": …}`) is intended.
- **#561** (closes #481; `backend/` 4, `playbook/` 1, `docs/` 3): validation also returns `skipped_steps` and per-step `resolved_settings`.
  Review by `Fakhriyramadhan25`: posting `resolved_settings` back as `settings` fails with 422 on input-derived values ("Is `resolved_settings` meant only for display?"), and `skipped_steps` uses `["plan", "expansion_perfect"]` while `resolved_settings` uses `"plan/expansion_overnight"`: "Would be good to settle on one format".
- **#564** (closes #482; `frontend/` 27): frontend types and API clients follow the new API; OpenAPI type generation deferred.
  Six unresolved CodeRabbit threads (three "Major": non-default selection in new runs, saved drafts lost on shape change, Start blocked when inputs are required).
  Reviewer noted every run is "overnight" until #484/#565 lands.
- **#565** (closes #484; `frontend/` 8, `docs/` 1): run form gets one field per playbook input (`string`/`number`/`boolean`/`choice`), with per-field issues.
- **#573** (closes #383; `docs/` 1, `frontend/` 1): user guide says inputs instead of global settings.
- **#575** (part of #488; `docs/` 2, `mkdocs.yml`): adds `docs/contributing/decisions/0488-playbook-inputs-and-settings-in-the-api.md` ("Keep a run's inputs and step settings apart, and evaluate a playbook only in the backend"; status "Implemented in #551, #556, #561, #564, #565"; "Decided in" left as a placeholder).
  Open threads: `brynpickering` asks `siddharth-krishna` "are we numbering by the issue/PR that starts these or in order they get added as ADRs?"; `brynpickering` and `KristijanFaust-OET` agree the history narrative in Context should be cut, pending Sid's direction.
  No answer from `siddharth-krishna` yet.

### 1c. Other open PRs on playbook catalogue, run UI and runner

| PR | Title | State | Scope |
| --- | --- | --- | --- |
| manta-plan/manta#312 | feat: add record property, dim, and dim coord refs as block config types | OPEN | `playbook/` 10, `playbook-library/` 7, `backend/` 1 |
| manta-plan/manta#320 | feat: water value calculation block | OPEN | `playbook-library/` 17 (block only; closes #306) |
| manta-plan/manta#321 | chore: update highs solver to v1.16 | OPEN | solver bump (closes #14); no syntax change |
| manta-plan/manta#572 | feat: per block logs endpoint | OPEN | `backend/` 7, `docs/` 4 (closes #537) |
| manta-plan/manta#592 | feat: show step details | OPEN | `frontend/` 13 (closes #329) |
| manta-plan/manta#588 | fix: remove the "Use defaults" button from block settings | OPEN | `frontend/` 1 (closes #521) |

- **#312** (closes #311): annotations `RecordProperty`/dim/coordinate refs let a block setting name datarecord contents; the catalogue gets `x-manta-record: {dim, kind: property|coordinate|creates}`.
  Backend work to fill enums from the selected record is explicitly out of scope (tracked in #426).
  Open threads by `KristijanFaust-OET`: multi-dimension labels such as `snapshot` are dicts, not strings; "Won't the options list be huge in practice?" (`brynpickering`: "Could be, yeah, should deal with that.").
- **#572**: `GET /v1/runs/{id}/logs?step=<name>` returns a step's block-run logs; open thread on offset paging skipping lines (`KristijanFaust-OET`: not a blocker).
- **#592**: run page shows per-step status/details from `GET /v1/runs/{id}/steps`.
- **#588**: removes "Use defaults" reset from draft block settings (playbook config is case-specific, per #521).

### 1d. Merged history that defines the current engine and contracts

| PR | Title | Merged | Relevance |
| --- | --- | --- | --- |
| manta-plan/manta#171 | feat: add playbooks and blocks base to manta | 2026-09-30 | Adds `playbook/` (format, interpreter) and `playbook-library/`, decoupled from Prefect; `register_lazy` block registry |
| manta-plan/manta#172 | feat: introduce manta runner and minimal playbook integration | 2026-09-30 | Adds `runner/`, `playbook-worker`/`block-worker`, one container per block |
| manta-plan/manta#182 | feat: implement endpoints for working with playbooks and runs | 2026-10-07 | List/detail playbooks, step data, run outputs (`backend/`) |
| manta-plan/manta#195 | feat: add playbook validations | 2026-10-27 | `find_playbook_issues`, `POST /v1/playbooks/{name}/validate`, 422 on invalid run; block settings refuse unknown keys |
| manta-plan/manta#225 | feat: update playbooks and blocks to work with datarecords rather than .nc files | 2026-11-05 | Steps pass datarecord pointers |
| manta-plan/manta#236 | feat: add playbook config dialog and form to the run flow | 2026-11-16 | Frontend run dialog; derives active steps from `when` |
| manta-plan/manta#253 | feat: run API polish | 2026-11-10 | Run/step API polish (closes #252) |
| manta-plan/manta#287 | feat: wire data records metadata with projects, data catalogue, and playbook | 2026-11-19 | Frontend run starts from a record's `inputs` revision |
| manta-plan/manta#316 | feat: revamp runs and playbook UI in the project workspace | 2026-11-23 | Current run drawer, step config form, flow view |
| manta-plan/manta#342 | feat: run blocks on a datarecord Revision, one Workspace per block run | 2026-11-22 | `RevisionRef` contract between steps |
| manta-plan/manta#430 | feat: playbook runs rate limiting and timeout | 2026-11-27 | Global `MANTA_PLAYBOOK_TIMEOUT_SECONDS`, `MANTA_BLOCK_TIMEOUT_SECONDS`, `MANTA_MAX_CONCURRENT_PLAYBOOK_RUNS` (partly #210) |
| manta-plan/manta#452 | feat: add concurent user's run limit | 2026-11-30 | `MANTA_MAX_CONCURRENT_RUNS_PER_USER` (closes #210) |
| manta-plan/manta#468 | feat: clean-up stuck playbook runs | 2026-12-02 | Heartbeat timeout marks orphaned runs crashed (closes #453) |
| manta-plan/manta#536 | fix: make settings display titles human readable | 2026-12-03 | Catalogue titles from pydantic model titles |

### 1e. Closed, unmerged PRs with design discussion

- manta-plan/manta#162 "DO NOT MERGE - Playbook implementation plan": `playbooks-requirements-proposal.md` and PoC comparisons.
  Threads on resources: `brynpickering` "The Blocks will need to define _some_ information on resource requirements"; `KristijanFaust-OET` "concrete values should be produced by orchestration/playbook logic"; `siddharth-krishna` "blocks define some default requirements and Manta users can override it when they configure a playbook for a run." Also settles one interpreter, imported as a library.
- manta-plan/manta#160 "docs: add architecture design docs": `docs/design/04-blocks-and-playbooks.md` notes "Resource requirements are not modelled. No block declares CPU, memory or wall…".
- manta-plan/manta#165, manta-plan/manta#166, manta-plan/manta#177: PoCs (Fable) of playbook/Prefect integration and an early "create run" flow; no review discussion.

---

## 2. Open issues

Linked PRs come from each issue's closing references, plus PR bodies.
GitHub's cross-reference timeline returned none for these issues.

### 2a. Syntax and engine

| Issue | Title | Labels | Summary | Linked PRs |
| --- | --- | --- | --- | --- |
| manta-plan/manta#477 | Build a playbook/block setting from an input | playbooks | Mixed text+expression values and operand-returning `&&`/`\|\|` with `format`. | #516 |
| manta-plan/manta#522 | Add option to select on a dimension in playbook steps | playbooks | `select:` on a step to run one member (period, scenario) instead of per-block `period` settings. | #523 |
| manta-plan/manta#528 | Extend playbook input type options | playbooks | `coordinate`, `list`, `dict` input types. | #533 |
| manta-plan/manta#464 | Remove playbook default config files | playbooks | Model-specific configs move to tests, inputs or required block settings. | #547 |
| manta-plan/manta#311 | Allow block config to reference record entries as enums | playbooks | Mark block settings as datarecord references for validation and dropdowns. | #312 |
| manta-plan/manta#426 | Hook block / playbook record references into frontend | none | Frontend/backend use of `x-manta-record` from #312 (property/coordinate/creates). | (#312 prerequisite) |
| manta-plan/manta#269 | Validate playbook config against the datarecord's dimensions | enhancement | `myopic`/`perfect` fail because declared dims differ from records; options: blocks declare dims vs backend reads record. | none |
| manta-plan/manta#308 | debug flag for playbooks | playbooks | Global flag so optimise blocks use the LP API and store LPs. | none |
| manta-plan/manta#550 | Conditionally available block config | playbooks, frontend | Block schema declares a group active only when a boolean is true (e.g. `load_shedding`). | (#547 context) |
| manta-plan/manta#362 | Implement own version of PyPSA's rolling horizon optimisation | playbooks | Block-internal rolling horizon. | none |

### 2b. Backend and frontend integration (meta issues and sub-issues)

| Issue | Title | Labels | Summary | Linked PRs |
| --- | --- | --- | --- | --- |
| manta-plan/manta#488 | [meta] handling playbook `inputs` in app | playbooks | Tracks #478, #479, #482, #484, #383. | #575 (ADR) |
| manta-plan/manta#489 | [meta] dynamic playbook config validation | playbooks | Tracks #481, #485. | none |
| manta-plan/manta#490 | [meta] Run stage playbook flow view | playbooks | Tracks #480, #486. | none |
| manta-plan/manta#478 | Playbook detail returns inputs and the playbook document | playbooks, backend | Detail returns input specs, doc, block schemas; drop 501. | #551 |
| manta-plan/manta#479 | Keep inputs and step settings apart in run requests | playbooks, backend | `{inputs, settings}` instead of one `config`. | #556 |
| manta-plan/manta#480 | Run steps are listed by step path | playbooks, backend | Nested steps show `UNKNOWN`; list block runs by path. | none |
| manta-plan/manta#481 | Playbook validation returns the planned steps and resolved settings | playbooks, backend | `skipped_steps`, `resolved_settings`; frontend must not copy the grammar. | #561 |
| manta-plan/manta#482 | Types and API clients follow the new playbook API | playbooks, frontend | Replace `when`, `globals`, `config_path`, `x-manta-input` in TS types. | #564 |
| manta-plan/manta#484 | Reflect playbook `input` types in the Run form | playbooks, frontend | One field per input. | #565 |
| manta-plan/manta#485 | Run draft inputs and settings are checked while the user edits | playbooks, frontend | Debounced validation, per-field issues. | none |
| manta-plan/manta#486 | Show nested and skipped steps in the Run tab | playbooks, frontend | Flow view with nested steps and `skipped`. | none |
| manta-plan/manta#487 | A playbook step settings panel greys out values fixed by playbook `inputs` | playbooks, frontend | Grey out `with` settings with tooltip. | none |
| manta-plan/manta#382 | Grey out `with` playbook settings in FE | none | Same intent as #487, raised from #381; possible advanced override. | none |
| manta-plan/manta#383 | Rename all references to `globals` in FE & BE | none | Align FE/BE to no `globals`. | #573 |
| manta-plan/manta#529 | Playbook validation and run steps return the coordinate label selection on a step | playbooks, backend | `resolved_select` per step. | none |
| manta-plan/manta#530 | The Run tab shows the member that a step selects | playbooks, frontend | Show `period: 2050` on a node. | none |
| manta-plan/manta#531 | Playbook detail and validation handle `list`, `dict` and `coordinate` inputs | playbooks, backend | Backend returns 501 for such inputs without defaults today. | none |
| manta-plan/manta#532 | Give the Run form fields for `list`, `dict` and `coordinate` inputs | playbooks, frontend | `coordinate` as dropdown of record labels. | none |
| manta-plan/manta#521 | Remove "Use defaults" button | bug, frontend | Defaults are case-specific. | #588 |
| manta-plan/manta#329 | Show step progress on the run page | enhancement, good first issue, frontend | Use `GET /v1/runs/{id}/steps`. | #592 |
| manta-plan/manta#537 | Run logs endpoint returns the logs of a step | backend | `?step=` on logs endpoint. | #572 |
| manta-plan/manta#534 | Run tab shows per-block logs | enhancement, frontend | Frontend for #537. | (#572 backend) |
| manta-plan/manta#545 | Allow inspection only of run investment periods | playbooks, frontend | Inspect tab limits periods to those run. | none |
| manta-plan/manta#268 | Hide the single-block playbook in the FE | good first issue, playbooks, frontend | Exclude test playbook from catalogue. | none |
| manta-plan/manta#184 | Build a robust BE implementation of a playbook's configuration | playbooks | Block defaults + playbook-level config; comment by `brynpickering` proposes `${{ inputs.foobar }}` mapping and hiding mapped settings. | none |
| manta-plan/manta#154 | Add BE entities for config and playbooks | none | M2.1 plan: block-level config only. | none |
| manta-plan/manta#187 | Manta's database representation of playbooks and runs | playbooks | Store playbooks and run config in Manta DB. | none |
| manta-plan/manta#188 | Separate the repos for blocks/playbook libraries | playbooks | Library sync, block image versioning per run. | none |
| manta-plan/manta#189 | Additional endpoints for operating runs | playbooks | Per-block logs, cancel runs, etc. | none |
| manta-plan/manta#370 | Record which revisions a run reads and writes in the Manta DB | none | Move run↔revision links from Prefect artifacts to `runs` columns. | none |

### 2c. Parallelism, loops, resources, timeouts, retries, caching, data passing

| Issue | Title | Labels | Summary | Linked PRs |
| --- | --- | --- | --- | --- |
| manta-plan/manta#191 | Playbook advanced features | playbooks | Parent of #196, #197, #198: parallel steps and runtime loops. | none |
| manta-plan/manta#196 | Parallelising (and consolidation) playbook step | playbooks | `foreach: [weather_year, project]`, pre-sliced data, N×M output revisions and a consolidation step (`${{ steps.cba.output }}`). Comments: keep intermediate revisions + consolidating block (`KristijanFaust-OET`); separate branches then consolidation block, and multi-revision block input that isn't "configuration" (`brynpickering`); Nov 16: "parallel steps and consolidation are one design", open whether consolidation is explicit; `coroa` favours a merge node in the revision tree (`siddharth-krishna`). | none (closed #220 was a duplicate) |
| manta-plan/manta#197 | Playbook dynamic loops | playbooks | Loops to convergence (expand→dispatch→check) and to a fixed limit (day-ahead/intraday per day). `KristijanFaust-OET` asks whether it differs from a runtime loop over DR results. | none |
| manta-plan/manta#198 | Handling decomposed optimisation orchestration | none | Multi-machine decomposition, per-block pods, MPI. | none |
| manta-plan/manta#211 | Add the MVP playbook to Manta | none | MVP playbook needs "parallel runs, a loop, and consolidation"; depends on #199, #227, #196, #197. | none |
| manta-plan/manta#199 | Make a PoC of the MVP playbook | none | Sprint plan: schema (#227) then parallel+consolidation (#196) and loops (#197), "about three weeks". | none |
| manta-plan/manta#192 | Compute resources per block | none | Blocks define recommended resources; Manta can override. | none |
| manta-plan/manta#126 | Smart compute scaling | none | Per-user scaling that overrides block compute. | none |
| manta-plan/manta#123 | GPU solving | none | Empty body. | none |
| manta-plan/manta#127 | [KEY FEATURE] Decomposition executor, ie. MPI distributed solves | none | Empty body. | none |
| manta-plan/manta#379 | Allow end users to set their custom timeouts on playbooks and blocks. | none | Empty body; created at `siddharth-krishna`'s request in #210 after global timeouts. | none |
| manta-plan/manta#190 | K8s execution environment | none | Production safeguards "like timeouts, retries, concurency limits". Only issue mentioning retries. | none |
| manta-plan/manta#77 | Execute blocks on k8s | none | k8s for block execution. | none |
| manta-plan/manta#124 | Intermediate data caching | none | Skip a step if input revision, block config and block code are unchanged. | #705 (open since the refresh of 2026-12-13) |
| manta-plan/manta#3 | [KEY FEATURE] Handle batches of scenarios | none | Batches of scenario variations (sensitivity). | none |
| manta-plan/manta#18 | [KEY FEATURE] Build custom Playbooks | none | User-defined playbooks via text, GUI, AI. | none |

No open issue is dedicated to passing data between steps (step outputs, multi-input or joining blocks); the topic lives only in #196's discussion and closed #220.

### 2d. Closed issues that hold the original syntax design (background)

- manta-plan/manta#227 "Update playbook config to GH workflow syntax" (closed by #381): the proposal, including a future sketch with `loop: {until: ${{ steps.check.outputs.… }}, max-iterations}`, `loop: {over: day}`, `strategy: {matrix: {weather_year: all, project: ${{ inputs.projects }}}, fail-fast, max-parallel}`, nested `steps:` groups, and a `consolidate` step.
  Nov 19 note (`siddharth-krishna`): the PR should cover "parallel steps, loops, and resources".
- manta-plan/manta#232 "Passing `inputs` up from nested playbooks & config down to nested playbook blocks" (closed by #381): options (1) explicit re-declaration, (2) automatic promotion, (3) per-child input section; author preferred (2), which became `inputs: inherit`.
- manta-plan/manta#210 (closed by #430/#452): global run timeout and concurrency limits; discussion on per-playbook/user timeouts led to #379.
- manta-plan/manta#220 (closed as duplicate of #196): how consolidation blocks get multiple inputs.

---

## 3. The "before" state

The first PR of the new syntax, manta-plan/manta#381, merged as `dee57eedfae7660650bd47ae111efeb979838029` on 2026-11-30.
Its first parent, the last `main` commit with the old syntax, is **`a706c035b97d4a95355bcdcb4176f5221945c45e`** ("ci: publish images to GHCR and simplify deployment (#433)", 2026-11-30 15:27 UTC).

Schema (`playbook/src/playbook/playbooks/playbook.schema.json` at that commit):

- `PlaybookDoc`: `name` (required), `initial_data: {dims: [str]}`, `steps: [StepDoc]`.
- `StepDoc`: `name` (required), exactly one of `block` (registered name) or `playbook` (name/path, or an inline `PlaybookDoc`), optional `when`, optional `inputs` (mapping of block input name → string reference).
- `WhenDoc`: `{config: <dotted path, e.g. globals.expansion_mode>, equals: <value>}`, a single equality test.
- No typed playbook inputs.
  Settings came from a separate config document per playbook (`playbook-library/.../playbooks/configs/<name>.yaml`) with a `globals` mapping plus one settings mapping per step name; a nested playbook's settings sat under its step name (`child_config`).

Execution model (`execution.py`, `playbook.py` at that commit):

- Steps run sequentially in list order; each step receives the revision the previous step produced.
- `Playbook.active(config)` decides once, before running, which steps run, by evaluating each `when` against the config.
- A step could pull an earlier step's revision into a block setting with `inputs: {<name>: ${steps.<id>.<output>}}` (`OutputRef`, only output `output`); the block declared such inputs (`INPUTS`, `merge_config`).
- A `playbook` step ran its child recursively, with the child's config and wired inputs from outside.
- `execute_playbook` ran `raise_for_playbook_issues` (from #195) first; a `BlockRunner` protocol let Manta's runner run each block in its own container (one Prefect flow run per block).

Example, verbatim from `a706c035:playbook-library/src/playbook_library/playbooks/expand.yaml`:

```yaml
# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

# yaml-language-server: $schema=../../../../playbook/src/playbook/playbooks/playbook.schema.json

name: expand

initial_data:
  dims: [snapshot]

steps:
  - name: expansion_overnight
    block: overnight_capacity_expansion
    when:
      config: globals.expansion_mode
      equals: overnight

  - name: expansion_myopic
    block: myopic_capacity_expansion
    when:
      config: globals.expansion_mode
      equals: myopic

  - name: expansion_perfect
    block: perfect_capacity_expansion
    when:
      config: globals.expansion_mode
      equals: perfect
```

Its settings file `configs/expand.yaml` at that commit:

```yaml
globals:
  expansion_mode: overnight


expansion_overnight: {}

expansion_myopic: {}

expansion_perfect: {}
```

The other shipped playbook, `cluster_expand_dispatch.yaml`, also used the step-output wiring: `inputs: {capacity_source: ${steps.expansion_overnight.output}}` on `dispatch`.

---

## 4. The "after" state as the open stack defines it

On `main` now (from #381), the schema `$defs` are `PlaybookDoc {name, initial_data, inputs, steps}`, `BlockStepDoc {id, if, block, with}`, `PlaybookStepDoc {id, if, playbook, with, inputs}`, and `StringInput`/`NumberInput`/`BooleanInput`/`ChoiceInput {type, description, required, default[, options]}`.
`CATALOGUE_VERSION = 2`.

| Syntax element or contract | Introduced by | State |
| --- | --- | --- |
| `name`, `initial_data.dims` (kept; note says to drop `dims` once the backend reads the record) | pre-existing; kept in #381 | merged |
| Typed `inputs`: `string`, `number`, `boolean`, `choice` with `options`; `required`, `default`, `description` | #381 | merged |
| Step `id` (replaces `name`); step path `plan/expansion_myopic` in issues | #381 | merged |
| `block` step; `playbook` step (name/path or inline doc) | pre-existing; kept in #381 | merged |
| `with` (fixed block settings; on a `playbook` step, the child's inputs) | #381 | merged |
| `inputs: inherit` on a `playbook` step (promote unset child inputs) | #381 | merged |
| `if: ${{ … }}` (replaces `when`), only `inputs.*` referenced, evaluated before any step runs | #381 | merged |
| `${{ }}` expressions, `lark` grammar: `== != < <= > >=`, `&& \|\| !`, brackets, literals | #381 | merged |
| `apply_settings` (run settings merged into `with`; keys set by `with` refused) | #381 | merged |
| Removal of `${steps.<id>.output}` wiring, block `INPUTS`/`OUTPUTS`, `x-manta-input` | #381 | merged |
| Text with expressions in `with` (`seg_${{ inputs.segments }}`) | #516 | open |
| `format()` function; `&&`/`\|\|` return an operand | #516 | open |
| `case(condition, value, …, default)` function | agreed in the #516 thread | not in a PR |
| `select: {<dim>: <member>}` on a step, `RevisionRef.selection`, `dims` checks | #523 | open |
| Input types `coordinate` (`dim:`), `list`, `dict` (`properties:`) | #533 | open |
| Shipped blocks honour `selection`; playbook `cluster-expand-dispatch-period` | #533 | open |
| No default config YAMLs; values become block defaults or required inputs | #547 | open |
| Block config typed as record references (`x-manta-record`) | #312 (separate stack) | open |
| API: playbook detail returns `inputs`, `default_settings`, `doc`, `blocks`; `input_path`/`setting_path` on issues | #551 | open |
| API: run/validate take `{inputs, settings}`; stored on `runs`; literal `with` values overridable, expression values not | #556 | open |
| API: validation returns `skipped_steps`, `resolved_settings` | #561 | open |
| Frontend types, inputs form | #564, #565 | open |
| An ADR draft on inputs and settings in the API | #575 | open |

---

## 5. Existing ADR process (on `main`)

`docs/contributing/decisions/index.md`:

- **When**: a decision costly to reverse or crossing services (service boundary, where data lives, a tool services depend on, frontend–backend–runner protocol, deployment).
  Not for team process or a choice inside one module.
- **Numbering**: file `NNNN-title.md`, where `NNNN` is the number of the PR that adds the ADR **or** of the issue where the decision was made, zero-padded to four digits.
  Issues and PRs share one sequence, so numbers never clash.
  Open the PR as a draft first to learn the number. (#575's thread asks which of the two to use; unanswered.)
- **Plan folder**: a short plan goes in the Design section; a long plan goes in `NNNN-title/` beside the ADR and is summarised in Design.
  Implementation PRs link to it and keep it current.
  The last PR to merge rewrites Design as built, deletes the folder, sets status Implemented, and links the plan at its last commit.
- **Editing**: an implemented ADR is not edited except status or prose clarity.
  A changed decision gets a new ADR; the old one becomes "Superseded by ADR N" (including MVP decisions revisited later).
- **Steps**: copy the template, fill it in (link to discussions rather than copying), add a row to the index table and the page to the "Architecture decisions" nav in `mkdocs.yml`.

`docs/contributing/decisions/_template.md`:

- Title `# ADR N: The decision, as a short statement`.
- Header table: `ADR`, `Status` (Proposed, Accepted, Implemented, or Superseded by ADR N, with date), `Decided in` (meeting, issue or PR, linked), `Plan` (folder, then plan at last commit; omit if none).
- Sections: **Context** (problem and constraints, a few sentences); **Decision** (what was decided; each rejected option in a line with why); **Design** (services, ownership, communication, optional diagram; the plan until built; omit for decisions without design); **Consequences** (easier, harder, which services change; when to revisit if stage-bound).

Existing ADRs:

- On `main`: ADR 497 "Inject per-instance settings into a deployment from GitHub", Implemented (`0497-inject-instance-settings-from-github.md`, from #497).
- In open PRs: An ADR draft "Keep a run's inputs and step settings apart, and evaluate a playbook only in the backend" (manta-plan/manta#575); ADR 303 "Read and edit datarecord stores through one session container per user and project" (manta-plan/manta#582).

Related design pages on `main` an ADR can link to: `docs/explanation/blocks-and-playbooks.md` (sections "The playbook format", "Settings and inputs", "Conditions look only at inputs", "Playbooks inside playbooks"), `docs/explanation/planned-changes.md` ("Resource requirements", "The log of each step", "Runs that start from and return records", "Kubernetes"), `docs/explanation/open-questions.md` (resource requirements fixed vs data-relative; catalogue pinning for saved playbooks; resuming a run; "Can a condition ever read data?"), `docs/reference/playbook/syntax.md`.

---

## 6. Gaps

Elements with neither a PR nor a dedicated open issue, or covered only partly:

| Element | Issue | PR | Notes |
| --- | --- | --- | --- |
| Parallel steps / fan-out over dimension members | #196, #191, #211 | none | none |
| Matrix over several dimensions or listed values (`strategy.matrix`) | #196 (two dims), #3 (batches) | none | Sketched in #227. |
| `max_parallel` / `fail-fast` / `continue_on_error` | none | none | Sketched in #227. |
| Joining/consolidation blocks; multi-revision block input; passing step outputs between steps (`steps.<id>.outputs`) | #196 discussion only; #220 closed as duplicate | none | #381 removed the old `${steps.<id>.output}` wiring. |
| Loops (over a dimension, until convergence, `max_iterations`) | #197, #191 | none | Sketched in #227. |
| Conditions or loop exits that read data (`if` on step results) | none (only `open-questions.md`) | none | #381 restricts `if` to inputs. |
| Resource requirements per step/block (CPU, memory, GPU) | #192, #126, #123 | none | `planned-changes.md`/`open-questions.md`. |
| Solver threads | none | #666 (merged 2026-12-11) | `HighsOptions.threads` since #666; under `MANTA_BLOCK_CPU_LIMIT` the backend sets it on every run (section 11a). |
| Per-step timeouts | #379 (empty body) | none | Only global timeouts (#430). |
| Retries | none dedicated (#190 mentions) | none | none |
| Caching / skip unchanged steps | #124 | #705 (open) | Section 11b. |
| Group steps (a step with its own `steps:`) | none | none | Sketched in #227 as nested `steps:`; not in #381. |
| Step display `name` (separate from `id`) | none | none | Raised by `brynpickering` in a #551 thread. |
| `case()` expression function | none | none | Agreed in #516 thread. |
| Typed `select` members checked against the dimension's type | #528/#531/#532 cover `coordinate` inputs | #533 (text only) | `siddharth-krishna` asked for richer types in #523. |
| `select` that cuts the data rather than annotating it | none | none | Questioned in #523. |
| Resume a run from its last finished step | none | none | `open-questions.md` only. |
| Catalogue/schema versioning of stored playbooks | #187, #188 (partly) | none | `open-questions.md`. |
| Per-step image/environment choice | #188 (partly) | none | `open-questions.md`. |
| Unifying step-path formats in API (`["a","b"]` vs `"a/b"`; nested vs path-keyed settings) | none | #556/#561 review comments | Raised by `Fakhriyramadhan25`. |

---

## 7. Refresh on 2026-12-06

Collected from GitHub with `gh`, and from `main` at `5eee2f2e`.
Sections 1 to 6 keep the state of 2026-12-04; this section lists only the differences.

### 7a. Merged since the survey

`main` is at `5eee2f2e164e95bf66af97f7a878f9dbb61f6011` (#573), seven commits after `3901bfdb`.

| PR | Merged (UTC) | Merge commit |
| --- | --- | --- |
| manta-plan/manta#312 | 2026-12-04 13:42 | `21d160ec` |
| manta-plan/manta#551 | 2026-12-04 15:58 | `2b9d7add` |
| manta-plan/manta#556 | 2026-12-04 15:59 | `48a9947c` |
| manta-plan/manta#561 | 2026-12-04 15:59 | `6c3f549b` |
| manta-plan/manta#564 | 2026-12-04 15:59 | `d80089b3` |
| manta-plan/manta#565 | 2026-12-04 15:59 | `5616b061` |
| manta-plan/manta#573 | 2026-12-04 15:59 | `5eee2f2e` |

Still open: #516, #523, #533, #547, #572, #575, #588, #592, #320 (now based on `main`), #321.
Closed by the merges: issues #311, #478, #479, #481, #482, #484, #383.
Every other issue in section 2 that this refresh checked is open: #480, #485, #486, #487, #382, #529, #530, #531, #532, #426, #269, #550, #545, #534, #379, #192, #196, #197, #124, #488, #489, #490.

### 7b. manta-plan/manta#575

- The file is now `docs/contributing/decisions/0488-playbook-inputs-and-step-settings.md` at head `6d9e07d6`, titled "Declare a playbook's inputs in the GitHub Actions syntax, and keep a run's inputs and step settings apart".
- `brynpickering` (2026-12-03, review): the ADR should cover the new playbook syntax as a whole, as a change from `globals` and `configs` across the playbook library, backend and frontend.
- `siddharth-krishna` (2026-12-04): backs that, suggests `brynpickering` takes over the PR, and answers the numbering question: number by issue or PR, and keep `index.md` roughly chronological.
- Its eight decisions, twelve rejected options and its backend and web app design are folded into ADR 227.

### 7c. The open engine PRs

- The head of #523 (`ae5584c8`, updated 2026-12-04) has `select` as a label: the block receives the whole revision and reads `self.selection`.
  ADR 227 decides the cut, `excludes` and `selectable`, and no PR has them yet.
- #523 sends `selection` inside `RevisionRef.to_dict`, so it changes the message between the playbook worker and the block worker.
  A CodeRabbit thread on #523 points this out.
- `coordinate`, `list` and `dict` inputs are only in #533.
  #533 carries a member as text, and nothing there reads the `dim` of a `coordinate` input.
- The head of #516 (`c7e0dd00`) has no `case()`.

### 7d. The backend and frontend on `main` at `5eee2f2e`

- Step paths: `settings` and `resolved_settings` use text joined with `/`; `skipped_steps` and an issue's `step_path` use a list; `default_settings` is nested by step id; the steps of a run use the id of a top-level step, and a nested step has the status `UNKNOWN`.
- The `runs` table has JSONB columns `inputs` and `settings` (migration `d7e2b9a41c63`).
- No endpoint returns the labels of a dimension or their type; the backend calls `find_playbook_issues(playbook, inputs)` with no record.
  `x-manta-record` reaches the frontend inside `blocks[*].config_schema`, and nothing in `frontend/src` reads it.
- `InputSpec` has the four scalar types only; `select` and the other input types are not on `main`.
  The 501 for an input the run form cannot enter is in #533, not on `main`.
- Frontend: `playbook-inputs-form.tsx` has fields for `boolean`, `choice`, `number` and `string`; the flow view lists top-level steps, shows a nested playbook as one node, and hides the steps in `skipped_steps`; it has no expression evaluator and nothing for `with` values or `select`.

---

## 8. The review of manta-plan/manta#523, recorded on 2026-12-06

The author gave these as the outcome of the review of #523.
On 2026-12-06 the head of #523 was still `ae5584c8`, without the code below.
#523 merged on 2026-12-10 as `f73215e4`, with `excludes`, `selectable`, and `CAPACITIES`.

Decided, built in #523:

- Capacity expansion blocks ignore every optimised capacity (`p_nom_opt`, `s_nom_opt`, `e_nom_opt`) of earlier revisions.
  An overnight run is an end-state run with existing capacity that it cannot extend, so overnight 2030 then overnight 2040 are independent.
  Dispatch blocks turn optimised capacities into fixed capacities and refuse undecided assets.
  Myopic carries forward only what its own earlier periods built in the same run.
  The rule is opinionated: some modellers carry capacity between expansion runs.
- Each block of `playbook-library` that solves a PyPSA network declares `CAPACITIES` as `Capacities.EXPAND` or `Capacities.FIXED`.
  There is no default, and a solving block without it fails.
  The engine and the catalogue do not have the flag.
- Rejected: a rule per dimension, registered by the library, that runs at the cut and drops assets inactive in the selected period and unbuilt earlier cohorts.
  "Built" differs per block, and the PyPSA tool of `datarecord` already drops inactive assets when it builds a network from a cut record.
- `time_partition` cannot run under any `select`, because it writes the `snapshot.<name>` property on the snapshot axis, which every member of every other dimension shares.
  `BlockDims.selectable=False` marks this.

Decided by the author on 2026-12-07:

- `datarecord` puts a selected dimension back on a write, through `Selection.lift`, and not the block on the PyPSA network.
  On `datarecord` main at `24c750f7`, the PyPSA tool writes results over a selection, but refuses a full export over one.
- A block reads the member it was cut to from `labels` on the `Selection` it receives, and not from a block input.
  `datarecord` has this today, so it needs no change there.
- Until `playbook-library` uses both, it reads past the cut through `narrowed_period`, `unnarrowed` and `_with_period`.
- The backend reads the dimensions and the parts of compound labels of a store from the manifest of the data record, so validation can accept `select: {weather_year: 2010}` (#269).

---

## 9. Refresh on 2026-12-09

Sections 1 to 8 keep their own dates; this section lists only the differences.
`main` is at `54d6140261543d484eaad8930c48b9c8d80168ee` (#670).

### 9a. Merged since the refresh of 2026-12-06

| PR | Merged | Commit | What it changed for ADR 227 |
| --- | --- | --- | --- |
| manta-plan/manta#572 | 2026-12-07 12:54 | `fa94dbdd` | `GET /v1/runs/{id}/logs?step=<id>` reads the log of a top-level step from the block run whose `step_name` matches. `KristijanFaust-OET` on paging: "Not needed for the MVP. No MVP playbook will have 200+ child runs, and after the MVP the datasource will change from prefect to manta DB." |
| manta-plan/manta#588 | 2026-12-07 11:46 | `e2f66842` | Removes the "Use defaults" button. |
| manta-plan/manta#619 | 2026-12-07 18:39 | `3e21f026` | Renames the shipped playbooks to `capacity-expansion` and `capacity-expansion-plus-dispatch` in `playbooks/`, and their files of default settings in `playbooks/configs/`; deletes `cluster_expand_dispatch.yaml`; sets `initial_data.dims: [period, snapshot]`; serves a seeded run from `Run.snapshot`. |
| manta-plan/manta#592 | 2026-12-07 20:07 | `3b2bf29d` | Shows the status and details of each step on the run page, and reads the steps again while a run is not finished. |
| manta-plan/manta#618 | 2026-12-08 15:35 | `6d93ec3c` | Shows a log tab for each top-level step. |
| manta-plan/manta#642 | 2026-12-09 08:48 | `29b74658` | `POST /v1/runs/{run_uuid}/cancel` and a Stop button; the run goes to `CANCELLING`, then `CANCELLED`, with the message "Stopped by the user." and no `failure`; 409 for a finished run; the `finish-playbook-run-cancellations` automation in `runner/src/runner/deploy.py`. |
| manta-plan/manta#635 | 2026-12-09 09:31 | `a469bd40` | Greys out the settings that `with` sets; `features/playbook-config/overrides.ts` finds the inputs of an expression with regular expressions; `checkableGroups` in `exclusiveSettings.ts`. |
| manta-plan/manta#645 | 2026-12-09 09:31 | `5b45073c` | Moves `load_shedding` to `preparation.load_shedding` on the dispatch block; leaves two `model_validator` rules in `pypsa_configs.py`, `overlap_must_be_shorter_than_horizon` and `drop_needs_entity`. |
| manta-plan/manta#649 | 2026-12-09 11:05 | `e2cdf37c` | Publishes a `result` reference in `store.json` for each completed step whose block is in `RESULT_BLOCKS`, with equal weight and no new table, after ADR 637. |

Still open: #516, #523, #533, #547, #320.
#575 is closed, and ADR 227 holds its decisions.

---

## 10. Refresh on 2026-12-10

Sections 1 to 9 keep their own dates; this section lists only the differences.
`main` is at `d5d623de` (#677).
This refresh read #516, #523, #533, #547, #585, #586, #660, #665, #677, and the stack of #685, #686, and #694.
For #516, #523, and #533, it read the code on `main` at `d5d623de` as well as each PR, so the table names what `main` has.
It covers every PR merged up to `d5d623de` that touches ADR 227.

### 10a. Merged since the refresh of 2026-12-09

#585, #586, #660, and #665 merged on 2026-12-09, but the refresh of that day did not read them, so they are listed here.

| PR | Merged | Commit | What it changed for ADR 227 |
| --- | --- | --- | --- |
| manta-plan/manta#585 | 2026-12-09 10:40 | `9a4302e2` | Routes to create, rename and delete references in `store.json`, with a compare-and-swap writer; `StoreReference` keeps unknown fields; a user can delete or rename a `result` reference; `add_references` keeps an existing name unchanged. |
| manta-plan/manta#586 | 2026-12-09 10:40 | `ca9e6ec2` | Commits a changeset to a reference as a new revision; refuses with 409 a reference whose revision is not of kind `scenario`, so results are never edited. |
| manta-plan/manta#660 | 2026-12-09 13:41 | `af751a02` | `myopic_capacity_expansion` aggregates once, solves each period on the merged network, and writes one revision for all periods; refuses a network without periods. |
| manta-plan/manta#665 | 2026-12-09 15:33 | `c67a3674` | Inspect lists the run-result charts first and offers "Actual" and "Starting" variants; nothing for ADR 227. |
| manta-plan/manta#516 | 2026-12-10 09:10 | `9d3cec90` | Text with expressions in `with`, `format()` and `case()` in `playbooks/expressions.py`; `&&`, `\|\|` and `!` return a boolean, not an operand; an `if` stays one whole expression and skips on `false`, `0`, `''` or `null`; a `number` input refuses NaN. |
| manta-plan/manta#523 | 2026-12-10 09:10 | `f73215e4` | `excludes` and `selectable` on `BlockDims`; `run_block` in `blocks/run.py` takes a selection, and the `run-block` flow calls `run_block_on`; each solving block of `playbook-library` declares `CAPACITIES`; `narrowed_period` and `unnarrowed` still read past the cut. |
| manta-plan/manta#533 | 2026-12-10 09:10 | `1684ecb0` | `coordinate` (`dim`), `list` (`items`, entries of any type but `list` or `dict`) and `dict` (`properties`, no own `required` or `default`) inputs in `syntax.py`; `resolve_inputs` passes a coordinate value on as text and reports an entry at an `input_path` of two parts; no `shape`, no `dims` check of `dim`, no `cluster_expand_dispatch_period.yaml`; the backend answers 501 on detail, validation and run for a `coordinate` or `list` input without a default, or a `dict` entry that needs a value. |
| manta-plan/manta#547 | 2026-12-10 09:10 | `9a305303` | Deletes `playbooks/configs/`; the playbook detail still has `default_settings`, now empty for every playbook. |
| manta-plan/manta#677 | 2026-12-10 11:48 | `d5d623de` | A loaded run asks the validate endpoint for its `resolved_settings` with its stored inputs and settings, against today's playbook; `draftResolvedSettings` becomes `resolvedSettings`; the frontend still evaluates no expression. |

### 10b. The stack of manta-plan/manta#685, #686, and #694

Stack order: `main` ← manta-plan/manta#685 ← manta-plan/manta#686 ← manta-plan/manta#694, all open.

- **#685** (head `2f004b0e`): the playbook detail drops `default_settings`, and `PlaybookService.run_playbook` merges the settings of a run into `with` once.
  `library_playbooks()` of `playbook-library` returns each playbook as a `PlaybookDoc`, without `LibraryPlaybook` and its default settings.
  In the frontend, `getInitialSettings` starts each top-level block step from no settings, `buildSettings` loses `withResetDefaults`, and `PlaybookDetail` and `run-node-config-form.tsx` drop `default_settings`.
- **#686** (head `92063d8b`): drops "Manta" from the names of `playbook` and `playbook-library`: `MantaBlock` becomes `Block`, and `x-manta-record` becomes `x-record`.
- **#694** (head `844e202c`, closes #268): `backend/src/manta/config/block_library_config.py` reads the block libraries from `MANTA_BLOCK_SOURCES` and loads their catalogues and playbooks once, at startup, through `known_catalogue` and `known_playbooks` of `playbook`.
  The backend no longer imports `playbook_library`.
  `playbook/src/playbook/playbooks/library.py` reads the `playbooks/` folder of a library, and `library_catalogue` in `blocks/registry.py` reads its `catalogue.json`, both without importing the library.
  `playbook` no longer reads `MANTA_BLOCK_SOURCES`; `python -m playbook.blocks` and `run_one --source` need the libraries named.
  The `run-block` flow gains a `locator` parameter, the `module:Class` of the block from the catalogue, and imports only that module through `import_block`.
  `runner/src/runner/config.py` loses `block_sources`, so a block container gets no `MANTA_BLOCK_SOURCES`.
  `record_contents` moves from `playbook_library/datarecord_helpers.py`, which is deleted, to `playbook/src/playbook/blocks/record_refs.py`.

---

## 11. Refresh on 2026-12-13

Sections 1 to 10 keep their own dates; this section lists only the differences.
`main` is at `7f1ae442` (#695).
This refresh read the merged PRs below in the code on `main` at `7f1ae442`, the open PRs #705, #716, #753, and #756 as diffs against `main`, and the branch `playbook/feat/time-segments-cap`.
Each merge time is the commit time of its squash commit on `main`, in UTC, and the head of an open PR is the head of its branch on `origin` on 2026-12-13.
None of #614, #685, #686, and #694 merged.

### 11a. Merged since the refresh of 2026-12-10

| PR | Merged | Commit | What it changed for ADR 227 |
| --- | --- | --- | --- |
| manta-plan/manta#704 | 2026-12-11 07:15 | `048f09cb` | `pin_capacity` in `pypsa_helpers.py` sets a decided capacity and its lower and upper bounds to the same value; `fit_capacities` fixes capacities through it. |
| manta-plan/manta#702 | 2026-12-11 09:26 | `026a1f3a` | A run and each of its steps have `start_time` and `end_time`; the lines of a log have a time. |
| manta-plan/manta#652 | 2026-12-11 10:34 | `22a11324` | The built-in Analyse dashboard; `RangeSlider` in `features/analyse/components/range-slider.tsx` and `features/analyse/lib/range-slider.ts`. |
| manta-plan/manta#666 | 2026-12-11 14:24 | `78b3fa04` | `job_limits` in `runner/src/runner/config.py` limits the memory (`MANTA_BLOCK_MEMORY_LIMIT_MB`, with no swap) and the CPUs (`MANTA_BLOCK_CPU_LIMIT`) of each block container, and `job_environment` sets `OMP_NUM_THREADS` under a CPU limit. `HighsOptions.threads` (default 0, at least 0) is in `linopy_configs.py`. Under a CPU limit, `_with_installation_settings` in `backend/src/manta/services/playbook_service.py` sets `optimize_config.solver_options.threads` of every step that has it, after the settings of a run, in the playbook detail and in every run; `config/block_limit_config.py` imports `block_threads` of `runner.config`. A run that sets `threads` passes validation, and the value is replaced without an issue. A playbook that sets `threads` through an expression makes `GET /v1/playbooks/{name}` answer 500, because nothing catches the `PlaybookHasIssuesError`. |
| manta-plan/manta#710 | 2026-12-11 15:41 | `9e8bc63a` | `RunStatus` is a `StrEnum` in `services/results/run_result.py`; a run gains `scenario`, `number`, and `result_revision_uuid`, and `GET /v1/runs` takes `?scenario=`. `_place_runs` in `run_service.py` sets `result_revision_uuid` to the revision of the last `result` reference of the run (`published[-1]`), so a run whose last step failed reports an intermediate result as its result. |
| manta-plan/manta#679 | 2026-12-11 16:22 | `1af74abb` | Keeps datarecord registrations only in the running session (ADR 373); rewrites `record-server/record-info.ts`, `record-server/api.ts`, and `datarecord_session_service.py`; `registerView` stays in `registrations.ts`. Its migration `a3f81c7d2e46` is the head on `main`. |
| manta-plan/manta#722 | 2026-12-13 03:35 | `18ea75bc` | A run starts from the revision of the scenario picked in the New Run panel. |
| manta-plan/manta#738 | 2026-12-13 03:57 | `cb26188f` | The run pickers of the Analyse tab read `GET /v1/runs`; `runsOf` in `features/analyse/lib/run-source.ts` lists the other `result` references of a run in `unwritten`, each as a run of its own. |
| manta-plan/manta#748 | 2026-12-13 04:15 | `d4e4de93` | The Run pages show the scenario and number of a run; the scenario of a run is not stored (#755). |
| manta-plan/manta#751 | 2026-12-13 15:13 | `13cec514` | `job_environment` gives a block container `PREFECT_API_AUTH_STRING`; `docs/howto/run-a-playbook-through-the-rest-api.md` asks for that login. |
| manta-plan/manta#695 | 2026-12-13 17:06 | `7f1ae442` | Makes `time_partition` faster and lowers its peak memory; nothing for ADR 227. |

#685 now conflicts with #666 in `backend/src/manta/services/playbook_service.py`, and #694 conflicts with #666 and #751 in `runner/src/runner/config.py`.

### 11b. Open PRs and branches

| PR or branch | Head | What it changes for ADR 227 |
| --- | --- | --- |
| manta-plan/manta#716 | `f6108aff` (`list-step-path`) | Lists the steps of a run by path, nested steps included, with a `SKIPPED` row for a step whose `if` is false; the `path` of a row is a list. The `run-block` flow gains a `step_path` parameter, a list beside `step_name`. It does not filter the child flow runs by the name of the `run-block` flow, add `prefect_states.py`, or return the `select` of a row. Its migration `a3f9d2c6b104` chains from `e5a1c8d3f7b2`, not from the head `a3f81c7d2e46`. |
| manta-plan/manta#705 | `ad9b3d0e` (`feat/block-output-cache`) | Reuses the output of a block run with the same block, settings, input revision with its selection, and image. `PrefectBlockRunner.run_block` keys the cache on a hash of these, with the defaults of the settings filled from the JSON schema of the block; `deploy.py` pins each image to its digest. A reused block run completes in the Prefect state `Cached`, with a `cached-from:` tag; the index is a `block-cache-*` artifact in Prefect. `RunStepResult` gains `cached` and `cached_from` (`run_uuid`, `step`), and the frontend labels such a step "Reused" with a link to the source run. It closes #124. |
| manta-plan/manta#753 | `32d64e73` | Adds `name` to `runs` and a route that renames a run; migration `960579a07b47` chains from `a3f81c7d2e46`. |
| manta-plan/manta#756 | `5ab57ecc` (`feat/record-run-scenario`) | Stores the scenario of a run in `runs.scenario` and takes `scenario` on `POST /v1/runs` (ADR 755); `_place_runs` reads the stored scenario. Migration `a8c2e5f1b374` chains from `a3f81c7d2e46`. |
| manta-plan/manta#750 | `6d9380d9` | Rewords `docs/howto/start-and-follow-a-run.md`, such as "stop" to "cancel"; nothing for ADR 227. |
| manta-plan/manta#700 | `eec88cb4` (`docs/adr-0699-save-drafts-as-scenarios`) | ADR 699, docs only; its "draft" is a scenario in the Build tab, not a run draft. |
| manta-plan/manta#621 | `31ac2433` | Moves explanation pages, such as those that "What every stage also delivers" in the plan names. |
| `playbook/feat/time-segments-cap` | `819b2ee7`, no PR | An `integer` input type; `minimum` and `maximum` on `NumberItem`, which `IntegerItem` subclasses; a `number` refuses NaN and infinity; `time_segments` is `type: integer, minimum: 1, maximum: 1000` in both expansion playbooks; `boundProblem()` in `frontend/src/features/playbook-config/inputs.ts` checks the bounds in the run form. |
