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
#   scripts/deploy/gcp-ssh.sh 'sudo bash -s -- --repo <url> --sha <sha> --site-host <host> --image-prefix <prefix> [--bind-ip <ip>] [--reset-data]' \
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
# --reset-data also deletes the data volumes (database, stored files, Keycloak
# users), so the instance starts from scratch. It keeps caddy-data: Let's
# Encrypt issues at most 5 certificates for the same name a week.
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
# Compose's project name (`name:` in compose-dev-fullstack.yaml) and the
# volume that holds Caddy's certificates.
PROJECT=manta
CADDY_VOLUME=caddy-data
INSTANCE_ENV=/etc/manta/instance.env

# Variables set here take precedence over backend/.env, whose SITE_ADDRESS
# (empty, plain HTTP) is only right for a local run.
compose() {
  local env_files=(--env-file backend/.env)
  if [ -f "$INSTANCE_ENV" ]; then
    env_files+=(--env-file "$INSTANCE_ENV")
  fi
  GIT_COMMIT=$(git rev-parse HEAD) \
    GIT_COMMIT_DATE=$(git log -1 --format=%cI) \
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

# Deletes the stack's volumes except Caddy's certificates. Run after `down`.
delete_data_volumes() {
  local volume
  for volume in $(docker volume ls --quiet --filter "label=com.docker.compose.project=$PROJECT"); do
    if [ "$(docker volume inspect --format '{{ index .Labels "com.docker.compose.volume" }}' "$volume")" != "$CADDY_VOLUME" ]; then
      docker volume rm "$volume" >/dev/null
      echo "    deleted $volume"
    fi
  done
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

# Everything lives in a function, called on the last line: the script arrives
# on stdin, and a command that reads stdin would otherwise swallow the rest.
main() {
  local repo="" sha="" reset_data=false
  while [ $# -gt 0 ]; do
    case "$1" in
      --repo) repo=$2 && shift 2 ;;
      --sha) sha=$2 && shift 2 ;;
      --site-host) SITE_HOST=$2 && shift 2 ;;
      --image-prefix) IMAGE_PREFIX=$2 && shift 2 ;;
      --bind-ip) BIND_IP=$2 && shift 2 ;;
      --reset-data) reset_data=true && shift ;;
      *) echo "Unknown argument: $1" >&2 && exit 2 ;;
    esac
  done
  if [ -z "$repo" ] || [ -z "$sha" ] || [ -z "$SITE_HOST" ] || [ -z "$IMAGE_PREFIX" ]; then
    echo "Usage: vm-deploy.sh --repo <url> --sha <sha> --site-host <host> --image-prefix <prefix> [--bind-ip <ip>] [--reset-data]" >&2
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

  # Pull while the previous version keeps serving, so the downtime is the
  # restart alone and a missing image takes nothing down.
  echo "==> Pulling images"
  if ! compose pull; then
    echo "Could not pull the images for $sha. Either the Deploy workflow's images job did not publish them, or the GHCR packages are private (they must be public: see the README, under \"Internal test deployment\")." >&2
    exit 1
  fi

  if [ "$reset_data" = true ]; then
    echo "==> Stopping the stack and deleting its data (keeping $CADDY_VOLUME)"
    compose down --remove-orphans
    delete_data_volumes
  else
    echo "==> Stopping the stack"
    compose down --remove-orphans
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
  local url="https://$SITE_HOST/v1/health" probe_ip=$BIND_IP
  if [ "$probe_ip" = 0.0.0.0 ]; then
    probe_ip=127.0.0.1
  fi
  echo "==> Checking $url on this VM"
  for _ in $(seq 1 60); do
    if curl -fsS -o /dev/null --max-time 5 \
      --resolve "$SITE_HOST:$HTTPS_PORT:$probe_ip" "$url" 2>/dev/null; then
      # Each deployment leaves the previous commit's images behind.
      docker image prune --all --force >/dev/null
      echo "==> Deployed $sha"
      return 0
    fi
    sleep 5
  done

  echo "No 200 from $url on this VM within 5 minutes. When the backend logs look fine, the frontend logs below say whether Let's Encrypt could not reach the VM (DNS record, firewall) or refused the request (rate limit)." >&2
  diagnostics
  exit 1
}

main "$@" </dev/null
