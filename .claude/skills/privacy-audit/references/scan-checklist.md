<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Scan checklist

Commands and known integration points for the privacy audit.
Run commands from the repository root. Put downloads and temporary files in the session's scratchpad, never in the repository.

## Code: hostnames

List every external host that tracked files name, without lock files:

```bash
git grep -ohE 'https?://[a-zA-Z0-9.-]+' -- ':!*.lock' ':!pixi.lock' ':!frontend/pnpm-lock.yaml' ':!*.ipynb' \
  | sed -E 's|https?://||' | sort | uniq -c | sort -rn
```

Ignore documentation links, `localhost`, Compose service names (`backend`, `prefect-server`, `seaweedfs`, `ollama`, `idp`) and test hosts (`example.org`, `models.test`).
Then show where each remaining host appears, and read those lines.

## Code: SDKs and services without a URL in the code

Define the keyword list once, and use it here and in the branch scan:

```bash
KEYWORDS='anthropic|openai|gemini|vertex|mistral|sentry|posthog|analytics|gtag|matomo|plausible|mapbox|maptiler|smtp|sendgrid|mailgun|gspread|google-cloud|google-auth|boto3|jsdelivr|unpkg|cdnjs|fonts.googleapis|webhook|discord|slack|huggingface|zenodo|script\.google|telemetry|analytics_enabled|do_not_track'
git grep -niE "$KEYWORDS" -- ':!*.lock' ':!pixi.lock' ':!frontend/pnpm-lock.yaml'
```

Also read the Keycloak realm (`docker/conf/manta-realm.json`) for `identityProviders` and `smtpServer`, and the font setup in `frontend/src/index.css`.

## Secrets

`gh secret list` gives the names of repository secrets, never their values. A secret such as `*_URL` or `*_WEBHOOK_URL` points to a service that no code URL names: find where the code reads it, and what the deploy passes to the instances (`scripts/deploy/instance-env.list`).

## Hidden fetches

A library can call a third party that no URL in the repository names. Check these at least:

- **DuckDB-Wasm extensions.** `LOAD <extension>` without a custom repository downloads from `extensions.duckdb.org`. Take the pinned version from `frontend/package.json`, download the package tarball from `https://registry.npmjs.org/@duckdb/duckdb-wasm/-/duckdb-wasm-<version>.tgz` into the scratchpad (`npm` may not be installed), and search `dist/duckdb-base.wasm` with `grep -a` for `extensions.duckdb.org`, `custom_extension_repository` and the extension name. Then check with `curl -I` that the extension file exists for the DuckDB versions the binary names (`https://extensions.duckdb.org/v<version>/wasm_eh/<name>.duckdb_extension.wasm`).
- **Map styles.** A style JSON can pull sprites, glyphs and tiles from further hosts. Fetch the style and list its URLs.
- **Container images.** List the `image:` lines of the compose files that the deploy script passes to `docker compose`, and follow their `include:`. Each registry (Docker Hub, Quay.io, GHCR) sees the VM's IP address.
- **Telemetry of self-hosted services.** Treat telemetry as a default of every self-hosted service, not of a known few. For each image the deploy runs (database, object store, workflow server, identity provider, proxy, monitoring agent), look up its pinned version's telemetry, usage-statistics or update-check setting in the upstream source or docs, read the command and environment the compose files pass, and record per service whether it sends, where to, and which flag switches it off. A service you did not check goes into a table note as unchecked, never into "Checked and not found".
- **User-written Markdown.** A renderer that allows images (`react-markdown` does by default) makes every viewer's browser load them from any host. Check how dashboard notes and similar fields render.
- Note in the report that a package analysis is not a browser observation.

## Docs site

Fetch the live docs page and list the external hosts it loads; theme fonts and README badges do not show up in a code grep (`$SCRATCH` is the scratchpad):

```bash
curl -sL https://manta-plan.readthedocs.io/en/latest/ -o "$SCRATCH/docs.html"
python3 -I -c "import re,sys; print(sorted(set(re.findall(r'(?:src|href)=\"(https?://[^/\"]+)', open(sys.argv[1]).read()))))" "$SCRATCH/docs.html"
```

## App legal pages

`git grep -niE 'privacy|legal|imprint|terms of use' <live-sha> -- frontend/src`, and `gh issue list --search 'privacy notice OR legal notice'` for open work on it.

## Branches

Scan only the lines each unmerged branch adds:

```bash
for b in $(git branch -r --no-merged main | grep -v HEAD); do
  base=$(git merge-base main "$b")
  hits=$(git diff "$base" "$b" -- ':!*.lock' ':!pixi.lock' ':!frontend/pnpm-lock.yaml' ':!*.ipynb' ':!*.svg' \
    | grep -E '^\+[^+]' \
    | grep -oiE "https?://[a-zA-Z0-9.:-]+|$KEYWORDS" \
    | sort -u | tr '\n' ' ')
  [ -n "$hits" ] && echo "$b: $hits"
done
```

Filter out the hosts that `main` already has, then read the matching lines of the branches that remain, with `git log -1 --format='%cs %an'` for their age.

## Deployment

- What each instance runs: GitHub's latest deployment record per environment, which also covers deployments started by hand and feature branches deployed to a test instance.

  ```bash
  for e in $(gh api repos/{owner}/{repo}/environments --jq '.environments[].name'); do
    gh api "repos/{owner}/{repo}/deployments?environment=$e&per_page=1" --jq ".[] | [\"$e\", .created_at, .sha[0:7], .ref] | @tsv"
  done
  ```

  A feature branch in the `ref` column means that branch's services reach testers already.

  Then `git grep -lF '<pattern>' <sha> -- .` for each provider, and `git log --oneline <sha>..origin/main` for what has not reached the instance yet. In zsh, quote `"${sha}:path"`, because `$sha:p` is a history modifier.
- Repository variables: `gh variable list` (zone default, sync targets, auto-deploy project).
- Zone per environment:

  ```bash
  for e in $(gh api repos/{owner}/{repo}/environments --jq '.environments[].name'); do
    printf '%s: ' "$e"
    gh api repos/{owner}/{repo}/environments/$e/variables --jq '[.variables[] | select(.name=="GCP_ZONE") | .value] | join(",")'
  done
  ```

  An empty value means the environment uses the repository default.
- Workflow activity: `gh run list --workflow <file> -L 4` for `deploy.yml`, `deploy-app.yml` and `user-sync.yml`. A scheduled workflow runs from `main`, whatever commit the instance runs.

## Links

- Code links: for each pinned link, `git cat-file -e <sha>:<path>`. In zsh, do not name a loop variable `path`, because it overwrites `PATH`.
- External links: `curl -sL -o /dev/null -w '%{http_code} %{url_effective}' -A 'Mozilla/5.0' --max-time 20 <url>`, and report every redirect.
- PDFs that a web-fetch agent saves but cannot read: extract them with `pdftotext -layout` and search for the terms you need.
