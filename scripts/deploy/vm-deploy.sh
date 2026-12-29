#!/usr/bin/env bash

# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

# Runs on the VM as root: installs Docker and git when they are missing (the
# only things a deployment needs, since the whole stack runs in containers),
# checks out a commit and (re)starts the whole stack
# from docker/compose-dev-fullstack.yaml, with the frontend on ports 80 and 443
# and the datarecord sessions of its users behind it. The VM builds
# nothing: the commit is only checked out for its compose files and
# backend/.env, and the images are pulled from a registry, where
# .github/workflows/publish-images.yml pushed them tagged with the commit SHA.
#
#   scripts/deploy/gcp-ssh.sh 'sudo bash -s -- --repo <url> --sha <sha> --site-host <host> --image-prefix <prefix> [--bind-ip <ip>] [--reset-data [--reset-accounts]]' \
#     < scripts/deploy/vm-deploy.sh
#
# --image-prefix is the registry path the images share (ghcr.io/manta-plan),
# followed by /manta-backend, /manta-frontend and so on.
#
# --bind-ip is the host address the frontend publishes ports 80 and 443 on,
# 0.0.0.0 (every interface) when left out. It is the only port the stack
# publishes: docker/compose-deploy.yaml drops the rest.
#
# --site-host is the public hostname (<vm_name>.manta-plan.org), which DNS
# already points at this VM. It becomes the frontend's SITE_ADDRESS, so its
# Caddy gets and renews a Let's Encrypt certificate for it and serves the site
# over HTTPS. The certificate lives in the caddy-data volume and outlives
# redeployments.
#
# /etc/manta/instance.env, when it exists, holds the instance's own settings
# (the Deploy workflow writes it, see instance-env.list). Compose reads it after
# backend/.env, both for the backend's environment and for the ${NAME:-default}
# the compose files substitute, so GUEST_LOGIN_ENABLED=false there hides
# "Continue as guest" and makes the backend refuse guest logins. The same
# images serve instances with and without guest logins.
#
# On a VM that runs as a service account, which gcp-ensure-vm.sh gives every
# new one, the script also sets up monitoring: it installs the Google Cloud Ops
# Agent with docker/conf/ops-agent.yaml, and makes Docker write every
# container's output to the journal (docker/conf/docker-daemon.json), where the
# agent picks it up. The agent then sends the VM's logs and metrics, and the
# metrics of each container, to Cloud Logging and Cloud Monitoring. A VM
# without a service account has nothing to send them with, so the script skips
# all of this there. This script is the only writer of /etc/docker/daemon.json.
#
# On an instance with CHAT_ENABLED=true in /etc/manta/instance.env, the script
# also starts docs-ingest (the profile `chat` in docker/compose-deploy.yaml),
# which brings the docs index of the AI chat in line with the commit's docs/.
#
# --reset-data also deletes the instance's data: the stored files, the docs
# index of the chat, and every database except Keycloak's. Keycloak's holds the
# user accounts and the admin login, so the same people can sign in afterwards.
# With --reset-accounts as well, the accounts go too and the instance starts
# from scratch. Both keep caddy-data: Let's Encrypt issues at most 5
# certificates for the same name a week.
#
# This script comes from the branch the workflow runs from, not from the commit
# being deployed. The commit must include docker/compose-deploy.yaml.
set -euo pipefail

APP_DIR=/opt/manta
PORT=80
HTTPS_PORT=443
SITE_HOST=""
IMAGE_PREFIX=""
IMAGE_TAG=""
BIND_IP=0.0.0.0
# Compose's project name (`name:` in compose-dev-fullstack.yaml), the volume
# that holds Caddy's certificates, and the volume of the Postgres that the
# backend, Prefect and Keycloak share.
PROJECT=manta
CADDY_VOLUME=caddy-data
POSTGRES_VOLUME=postgres-data
INSTANCE_ENV=/etc/manta/instance.env
OPS_AGENT_CONFIG=/etc/google-cloud-ops-agent/config.yaml
DOCKER_DAEMON_CONFIG=/etc/docker/daemon.json
JOURNALD_CONFIG=/etc/systemd/journald.conf.d/manta.conf

# Whether the instance has the AI chat on, which is what starts docs-ingest
# (the profile `chat` in docker/compose-deploy.yaml).
chat_enabled() {
  [ -f "$INSTANCE_ENV" ] && grep -qx "CHAT_ENABLED='true'" "$INSTANCE_ENV"
}

# Variables set here take precedence over backend/.env, whose SITE_ADDRESS
# (empty, plain HTTP) is only right for a local run.
compose() {
  local env_files=(--env-file backend/.env) profiles=""
  if [ -f "$INSTANCE_ENV" ]; then
    env_files+=(--env-file "$INSTANCE_ENV")
  fi
  if chat_enabled; then
    profiles=chat
  fi
  COMPOSE_PROFILES=$profiles \
    FRONTEND_PORT=$PORT \
    FRONTEND_HTTPS_PORT=$HTTPS_PORT \
    SITE_ADDRESS=$SITE_HOST \
    BIND_IP=$BIND_IP \
    MANTA_IMAGE_PREFIX=$IMAGE_PREFIX \
    IMAGE_TAG=$IMAGE_TAG \
    docker compose \
    "${env_files[@]}" \
    -f docker/compose-dev-fullstack.yaml \
    -f docker/compose-deploy.yaml \
    "$@"
}

diagnostics() {
  echo "==> Deployment failed. State of the stack:"
  compose ps --all || true
  echo "==> Last backend logs:"
  compose logs --no-color --tail 100 backend || true
  echo "==> Last frontend (Caddy) logs, which show why a certificate was not issued:"
  compose logs --no-color --tail 50 frontend || true
}

# delete_volumes_except <name>...: deletes the stack's volumes, except those
# whose name in the compose files is given. Run after `down`.
delete_volumes_except() {
  local volume name
  for volume in $(docker volume ls --quiet --filter "label=com.docker.compose.project=$PROJECT"); do
    name=$(docker volume inspect --format '{{ index .Labels "com.docker.compose.volume" }}' "$volume")
    if [[ " $* " == *" $name "* ]]; then
      echo "    kept $volume"
    else
      docker volume rm "$volume" >/dev/null
      echo "    deleted $volume"
    fi
  done
}

# Starts Postgres alone and waits until it takes connections over TCP. On an
# empty volume the image first runs docker/conf/postgres-init on a server that
# listens on its socket only, so an answer over TCP means the databases exist.
start_postgres_alone() {
  compose up --detach --no-build postgres
  local _
  for _ in $(seq 1 60); do
    if compose exec -T postgres sh -c 'pg_isready --quiet --host 127.0.0.1 --username "$POSTGRES_USER" --dbname postgres'; then
      return 0
    fi
    sleep 2
  done
  echo "Postgres did not take connections within 2 minutes, so its databases were not reset." >&2
  return 1
}

# Empties the shared Postgres except for Keycloak's database, which holds the
# user accounts and the admin login. It drops every other database, then
# creates the backend's and Prefect's again, empty, as docker/conf/postgres-init
# does on an empty volume: a new script there needs its database here too.
# Run while Postgres is the only service up. The names come from backend/.env,
# through the container's environment.
reset_databases_except_accounts() {
  compose exec -T postgres sh -s <<'EOF'
set -eu
sql() {
  psql --set ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres --no-align --tuples-only --command "$1"
}
for database in $(sql "SELECT datname FROM pg_database WHERE NOT datistemplate AND datname NOT IN ('postgres', '$KC_DB_URL_DATABASE')"); do
  sql "DROP DATABASE \"$database\" WITH (FORCE)" >/dev/null
  echo "    emptied the database $database"
done
sql "CREATE DATABASE \"$POSTGRES_DB\"" >/dev/null
sql "CREATE DATABASE \"$PREFECT_DB_NAME\" OWNER \"$PREFECT_DB_USER\"" >/dev/null
echo "    kept the database $KC_DB_URL_DATABASE"
EOF
}

# Installs Docker (with Compose), git and curl from Docker's own apt repository,
# see https://docs.docker.com/engine/install/debian/. Does nothing when they are
# already there, so a VM whose first setup was interrupted repairs itself.
install_docker() {
  if command -v git >/dev/null && command -v curl >/dev/null && docker compose version >/dev/null 2>&1; then
    echo "==> Docker, git and curl are already installed"
    return
  fi

  export DEBIAN_FRONTEND=noninteractive
  # A VM that just booted may still hold the dpkg lock for its own first-boot
  # package run: wait for it instead of failing.
  apt_get() { apt-get -o DPkg::Lock::Timeout=300 -y "$@"; }

  echo "==> Installing Docker and git"
  apt_get update
  apt_get install ca-certificates curl git
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  cat >/etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/debian
Suites: $(. /etc/os-release && echo "$VERSION_CODENAME")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
  apt_get update
  apt_get install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  systemctl enable --now docker
}

# Whether this VM runs as a service account, which is what lets it send logs
# and metrics to Google Cloud.
has_service_account() {
  curl -fsS -o /dev/null --max-time 5 -H 'Metadata-Flavor: Google' \
    http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/email 2>/dev/null
}

# install_if_changed <file of the checkout> <target>
# Succeeds when it changed the target, so the caller knows to restart whatever
# reads it. A copy that fails ends the deployment, because the callers test the
# result and would take the failure for an unchanged target.
install_if_changed() {
  if cmp -s "$1" "$2"; then
    return 1
  fi
  install -D -m 0644 "$1" "$2" || exit 1
}

# Installs the Google Cloud Ops Agent with Google's own installer, see
# https://cloud.google.com/monitoring/agent/ops-agent/installation, and gives
# it the configuration of this commit. Stays on major version 2, the one that
# configuration is written for. Also restarts an agent that is not running, so
# that a deployment whose restart failed is not the last one to try.
setup_ops_agent() {
  if dpkg-query --show --showformat '${Status}' google-cloud-ops-agent 2>/dev/null | grep -q 'ok installed'; then
    echo "==> The Ops Agent is already installed"
  else
    echo "==> Installing the Ops Agent"
    local installer
    installer=$(mktemp)
    curl -fsSL https://dl.google.com/cloudagents/add-google-cloud-ops-agent-repo.sh -o "$installer"
    bash "$installer" --also-install --version='2.*.*'
    rm -f "$installer"
  fi

  if install_if_changed docker/conf/ops-agent.yaml "$OPS_AGENT_CONFIG" ||
    ! systemctl is-active --quiet google-cloud-ops-agent; then
    echo "==> Restarting the Ops Agent with the configuration of this commit"
    if ! systemctl restart google-cloud-ops-agent; then
      echo "The Ops Agent does not start with docker/conf/ops-agent.yaml. Its own message is in: journalctl --unit 'google-cloud-ops-agent*' --since '5 minutes ago'" >&2
      exit 1
    fi
  fi
}

# Makes Docker write the output of every container to the journal, the ones the
# backend and Prefect start included, and lifts the journal's rate limit for
# it. Run while the stack is down: a changed setting restarts Docker, and only
# a container created afterwards uses it.
route_container_logs_to_journal() {
  if install_if_changed docker/conf/journald.conf "$JOURNALD_CONFIG"; then
    systemctl restart systemd-journald
  fi
  if install_if_changed docker/conf/docker-daemon.json "$DOCKER_DAEMON_CONFIG"; then
    echo "==> Restarting Docker to write container logs to the journal"
    systemctl restart docker
  fi
}

# Warns when a part of the monitoring is not running. Does not fail the
# deployment: the instance itself is up by then.
check_monitoring() {
  local unit
  for unit in google-cloud-ops-agent-opentelemetry-collector google-cloud-ops-agent-fluent-bit; do
    if ! systemctl is-active --quiet "$unit"; then
      echo "::warning::$unit is not running on this VM, so some of its logs or metrics do not reach Google Cloud. The reason is in: journalctl --unit $unit --since '10 minutes ago'"
    fi
  done
  if ! curl -fsS -o /dev/null --max-time 5 http://127.0.0.1:4194/metrics 2>/dev/null; then
    echo "::warning::cAdvisor does not answer on 127.0.0.1:4194 on this VM, so the metrics of its containers do not reach Google Cloud. The reason is in: docker logs ${PROJECT}-cadvisor-1"
  fi
}

# Warns when the docs index of the chat could not be brought in line with
# docs/. Does not fail the deployment: the instance itself is up by then, and
# the chat answers from the index of the previous deployment.
check_docs_ingest() {
  local container="${PROJECT}-docs-ingest-1" code status=0
  code=$(timeout 600 docker wait "$container" 2>/dev/null) || status=$?
  if [ "$status" = 124 ]; then
    echo "::warning::docs-ingest did not finish within 10 minutes on this VM, so the chat's docs index may be out of date. Its output is in: docker logs $container"
  elif [ "$status" != 0 ]; then
    echo "::warning::docs-ingest has no container to wait for on this VM, so the chat's docs index was not updated. Check that the docs-ingest service started: docker ps -a --filter name=$container"
  elif [ "$code" != 0 ]; then
    echo "::warning::docs-ingest failed on this VM (exit code $code), so the chat's docs index is out of date. When its output names a 403, the VM's service account lacks roles/aiplatform.user or the cloud-platform scope (see docs/contributing/test-deployment.md, under \"AI chat\"). The output is in: docker logs $container"
  fi
}

# Everything lives in a function, called on the last line: the script arrives
# on stdin, and a command that reads stdin would otherwise swallow the rest.
main() {
  local repo="" sha="" reset_data=false reset_accounts=false
  while [ $# -gt 0 ]; do
    case "$1" in
      --repo) repo=$2 && shift 2 ;;
      --sha) sha=$2 && shift 2 ;;
      --site-host) SITE_HOST=$2 && shift 2 ;;
      --image-prefix) IMAGE_PREFIX=$2 && shift 2 ;;
      --bind-ip) BIND_IP=$2 && shift 2 ;;
      --reset-data) reset_data=true && shift ;;
      --reset-accounts) reset_accounts=true && shift ;;
      *) echo "Unknown argument: $1" >&2 && exit 2 ;;
    esac
  done
  if [ -z "$repo" ] || [ -z "$sha" ] || [ -z "$SITE_HOST" ] || [ -z "$IMAGE_PREFIX" ]; then
    echo "Usage: vm-deploy.sh --repo <url> --sha <sha> --site-host <host> --image-prefix <prefix> [--bind-ip <ip>] [--reset-data [--reset-accounts]]" >&2
    exit 2
  fi
  if [ "$reset_accounts" = true ] && [ "$reset_data" = false ]; then
    echo "--reset-accounts deletes the accounts together with the data, so it needs --reset-data as well." >&2
    exit 2
  fi
  IMAGE_TAG=$sha
  if ! [[ "$BIND_IP" =~ ^(([0-9]|[1-9][0-9]|1[0-9]{2}|2[0-4][0-9]|25[0-5])\.){3}([0-9]|[1-9][0-9]|1[0-9]{2}|2[0-4][0-9]|25[0-5])$ ]]; then
    echo "--bind-ip must be an IPv4 address, got: $BIND_IP" >&2
    exit 2
  fi

  install_docker

  echo "==> Checking out $sha"
  git init --quiet "$APP_DIR"
  cd "$APP_DIR"
  git remote remove origin 2>/dev/null || true
  git remote add origin "$repo"
  git fetch --quiet --depth 1 origin "$sha"
  git checkout --quiet --force --detach FETCH_HEAD

  if [ ! -f docker/compose-deploy.yaml ]; then
    echo "This commit has no docker/compose-deploy.yaml, so it predates the current deployment setup and cannot be deployed this way. Deploy a more recent commit." >&2
    exit 1
  fi

  local monitoring=false
  if [ ! -f docker/conf/ops-agent.yaml ]; then
    echo "==> This commit predates the monitoring setup, so the deployment leaves monitoring as it is"
  elif ! has_service_account; then
    echo "==> This VM has no service account, so the deployment sets up no monitoring (see docs/contributing/test-deployment.md, under \"Monitoring\")"
  else
    monitoring=true
    setup_ops_agent
  fi

  # Pull while the previous version keeps serving, so the downtime is the
  # restart alone and a missing image takes nothing down.
  echo "==> Pulling images"
  if ! compose pull; then
    echo "Could not pull the images for $sha. Either the Deploy workflow's images job did not publish them, or the GHCR packages are private (they must be public: see docs/contributing/test-deployment.md, under \"How a deployment works\")." >&2
    exit 1
  fi

  if [ "$reset_data" = true ] && [ "$reset_accounts" = true ]; then
    echo "==> Stopping the stack and deleting its data and its user accounts"
    compose down --remove-orphans
    delete_volumes_except "$CADDY_VOLUME"
  elif [ "$reset_data" = true ]; then
    echo "==> Stopping the stack and deleting its data, except the user accounts"
    compose down --remove-orphans
    delete_volumes_except "$CADDY_VOLUME" "$POSTGRES_VOLUME"
    start_postgres_alone
    reset_databases_except_accounts
  else
    echo "==> Stopping the stack"
    compose down --remove-orphans
  fi

  if [ "$monitoring" = true ]; then
    route_container_logs_to_journal
  fi

  # Returns once the frontend has started, which waits for a healthy backend,
  # which in turn waits for every service it depends on. On a fresh volume the
  # backend first downloads the example data, which takes a few minutes.
  echo "==> Starting the stack"
  if ! compose up --detach --no-build; then
    diagnostics
    exit 1
  fi

  # Over HTTPS, with the site's own name but to this VM, so the check covers
  # Caddy's certificate too. Caddy answers on BIND_IP, or on loopback when that
  # is every interface. On plain HTTP Caddy only redirects to HTTPS. A
  # first certificate usually takes under a minute, more while the DNS record
  # is new.
  local url="https://$SITE_HOST/v1/health" probe_ip=$BIND_IP code
  if [ "$probe_ip" = 0.0.0.0 ]; then
    probe_ip=127.0.0.1
  fi
  echo "==> Checking $url on this VM"
  for _ in $(seq 1 60); do
    if code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 \
      --resolve "$SITE_HOST:$HTTPS_PORT:$probe_ip" "$url" 2>/dev/null) && [ "$code" = "200" ]; then
      # Each deployment leaves the previous commit's images behind.
      docker image prune --all --force >/dev/null
      if [ "$monitoring" = true ]; then
        check_monitoring
      fi
      if chat_enabled; then
        check_docs_ingest
      fi
      echo "==> Deployed $sha"
      return 0
    fi
    sleep 5
  done

  case "$code" in
    503) echo "$url returned 503. Check PostgreSQL and the backend logs." >&2 ;;
    000) echo "No HTTP response from $url. Check the frontend logs for certificate errors, the DNS record, and the firewall." >&2 ;;
    *) echo "$url returned HTTP $code. Check the frontend and backend logs." >&2 ;;
  esac
  echo "Verify the installed commit before retrying and leave completed resets unchecked." >&2
  diagnostics
  exit 1
}

main "$@" </dev/null
