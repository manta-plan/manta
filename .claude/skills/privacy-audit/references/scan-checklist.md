<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Scan checklist

Commands and known integration points for the privacy audit.
Run commands from the repository root, with `MAIN_SHA` and the other commits that step 1 of the skill records.
Each `git grep` reads one commit, never the working tree: run it for `"$MAIN_SHA"`, then again for each other named commit.
Read a file the same way, with `git show "${MAIN_SHA}:<path>"`, never from the checkout: this covers the files this checklist names and every grep hit.
Put downloads and temporary files in the session's scratchpad, never in the repository.

## Code: hostnames

List every external host that tracked files name, without lock files:

```bash
git grep -ohE 'https?://[a-zA-Z0-9.-]+' "$MAIN_SHA" -- ':!*.lock' ':!pixi.lock' ':!frontend/pnpm-lock.yaml' ':!*.ipynb' \
  | sed -E 's|https?://||' | sort | uniq -c | sort -rn
```

Ignore documentation links, `localhost`, Compose service names (`backend`, `prefect-server`, `seaweedfs`, `ollama`, `idp`) and test hosts (`example.org`, `models.test`).
Then show where each remaining host appears, and read those lines.

## Code: SDKs and services without a URL in the code

The branch scan uses the same keyword list, so set `KEYWORDS` there too:

```bash
KEYWORDS='anthropic|openai|gemini|vertex|mistral|sentry|posthog|analytics|gtag|matomo|plausible|mapbox|maptiler|smtp|sendgrid|mailgun|gspread|google-cloud|google-auth|boto3|jsdelivr|unpkg|cdnjs|fonts.googleapis|webhook|discord|slack|huggingface|zenodo|script\.google|telemetry|analytics_enabled|do_not_track'
git grep -niE "$KEYWORDS" "$MAIN_SHA" -- ':!*.lock' ':!pixi.lock' ':!frontend/pnpm-lock.yaml'
```

Also read the Keycloak realm (`docker/conf/manta-realm.json`) for `identityProviders` and `smtpServer`, and the font setup in `frontend/src/index.css`.

## Secrets

`gh secret list` gives the names of repository secrets, never their values.
A secret such as `*_URL` or `*_WEBHOOK_URL` points to a service that no code URL names: find where the code reads it, and what the deploy passes to the instances (`scripts/deploy/instance-env.list`).

## Hidden fetches

A library can call a third party that no URL in the repository names.
Check these at least:

- **DuckDB-Wasm extensions.**
  `LOAD <extension>` without a custom repository downloads from `extensions.duckdb.org`.
  Take the pinned version from `frontend/package.json`, download the package tarball from `https://registry.npmjs.org/@duckdb/duckdb-wasm/-/duckdb-wasm-<version>.tgz` into the scratchpad (`npm` may not be installed), and search `dist/duckdb-base.wasm` with `grep -a` for `extensions.duckdb.org`, `custom_extension_repository` and the extension name.
  Then check with `curl -I` that the extension file exists for the DuckDB versions the binary names (`https://extensions.duckdb.org/v<version>/wasm_eh/<name>.duckdb_extension.wasm`).
- **Map styles.**
  A style JSON can pull sprites, glyphs and tiles from further hosts.
  Fetch the style and list its URLs.
- **Container images.**
  List the `image:` lines of the compose files that the deploy script passes to `docker compose`, and follow their `include:`.
  Each registry (Docker Hub, Quay.io, GHCR) sees the VM's IP address.
- **Telemetry of self-hosted services.**
  Treat telemetry as a default of every self-hosted service, not of a known few.
  For each image the deploy runs (database, object store, workflow server, identity provider, proxy, monitoring agent), look up its pinned version's telemetry, usage-statistics or update-check setting in the upstream source or docs, read the command and environment the compose files pass, and record per service whether it sends, where to, and which flag switches it off.
  A service you did not check goes into a table note as unchecked, never into "Checked and not found".
- **User-written Markdown.**
  A renderer that allows images (`react-markdown` does by default) makes every viewer's browser load them from any host.
  Check how dashboard notes and similar fields render.
- Note in the report that a package analysis is not a browser observation.

## Docs site

Fetch the live docs page and list the external hosts it loads; theme fonts and README badges do not show up in a code grep (`$SCRATCH` is the scratchpad):

```bash
curl -sL https://manta-plan.readthedocs.io/en/latest/ -o "$SCRATCH/docs.html"
python3 -I -c "import re,sys; print(sorted(set(re.findall(r'(?:src|href)=\"(https?://[^/\"]+)', open(sys.argv[1]).read()))))" "$SCRATCH/docs.html"
```

## App legal pages

`git grep -niE 'privacy|legal|imprint|terms of use' "$MAIN_SHA" -- frontend/src`, repeated for each other named commit, and `gh issue list --search 'privacy notice OR legal notice'` for open work on it.

## Branches

Scan only the lines that each other named commit adds to `main`:

```bash
: "${MAIN_SHA:?set MAIN_SHA to the recorded main SHA}" "${KEYWORDS:?set KEYWORDS to the keyword list above}" &&
for b in <full SHA of each named commit other than main>; do
  base=$(git merge-base "$MAIN_SHA" "$b")
  hits=$(git diff "$base" "$b" -- ':!*.lock' ':!pixi.lock' ':!frontend/pnpm-lock.yaml' ':!*.ipynb' ':!*.svg' \
    | grep -E '^\+[^+]' \
    | grep -oiE "https?://[a-zA-Z0-9.:-]+|$KEYWORDS" \
    | sort -u | tr '\n' ' ')
  [ -n "$hits" ] && echo "$b: $hits"
done
```

Filter out the hosts that `main` already has, then read the matching lines of the commits that remain, with `git log -1 --format='%cs %an' "$b"` for their age.

## Deployment

- Commits labelled live or test: `git grep -lF '<pattern>' "$sha" -- .` for each provider, and `git log --oneline "$sha..${MAIN_SHA:?}"` for what `main` has that the commit lacks.
  In zsh, quote `"${sha}:path"`, because `$sha:p` is a history modifier.
- Repository variables: `gh variable list` (zone default, sync targets, auto-deploy project).
- Zone per environment:

  ```bash
  for e in $(gh api repos/{owner}/{repo}/environments --jq '.environments[].name'); do
    printf '%s: ' "$e"
    gh api repos/{owner}/{repo}/environments/$e/variables --jq '[.variables[] | select(.name=="GCP_ZONE") | .value] | join(",")'
  done
  ```

  The deploy's `gcp_zone` input overrides both variables (`GCP_ZONE: ${{ inputs.gcp_zone || vars.GCP_ZONE }}` in `deploy.yml`).
  So take the zone in this order: a `gcp_zone:` that a workflow passes for the environment (`git grep -nE 'gcp_zone: *[a-z]' "$MAIN_SHA" -- .github/workflows`), the environment's `GCP_ZONE`, then the repository's `GCP_ZONE`.
  A deployment started by hand can set the input too, and no record shows it: unless the user confirms the zone, mark it unverified.
  Report the zone of each environment that step 1 records for a labelled commit.
- Workflow activity: `gh run list --workflow <file> -L 4` for `deploy.yml`, `deploy-staging.yml` and `user-sync.yml`.
  A scheduled workflow runs from `main`, whatever commit the instance runs.

## Links

- Code links: for each pinned link, `git cat-file -e <sha>:<path>`.
  In zsh, do not name a loop variable `path`, because it overwrites `PATH`.
- External links: `curl -sL -o /dev/null -w '%{http_code} %{url_effective}' -A 'Mozilla/5.0' --max-time 20 <url>`, and report every redirect.
- PDFs that a web-fetch agent saves but cannot read: extract them with `pdftotext -layout` and search for the terms you need.
