#!/usr/bin/env bash

# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

# Runs on the VM as root: starts apply.py in a throwaway container, with the
# rows it gets on stdin. The User sync workflow calls it over SSH:
#
#   <rows> | scripts/deploy/gcp-ssh.sh 'sudo bash /opt/manta/tools/user-sync/apply-on-vm.sh [--dry-run] [--allow-mass-disable]'
#
# The container comes from the image of the running backend and joins its
# network, so it reaches Keycloak by its service name and no port is published.
# It gets the backend's own Keycloak settings, copied from the backend's
# container, and this folder read-only.
#
# On the VM, this script and apply.py are the ones of the commit that was last
# deployed (/opt/manta), not the ones of the branch the workflow runs from.
set -euo pipefail

PROJECT=manta
JOB_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

backend=$(docker ps --quiet \
  --filter "label=com.docker.compose.project=$PROJECT" \
  --filter "label=com.docker.compose.service=backend" </dev/null | head -n 1)
if [ -z "$backend" ]; then
  echo "::error::No backend container is running on this VM, so nothing was changed. Deploy the instance, then run the sync again." >&2
  exit 2
fi

image=$(docker inspect --format '{{ .Config.Image }}' "$backend" </dev/null)
network=$(docker inspect --format '{{ range $name, $_ := .NetworkSettings.Networks }}{{ println $name }}{{ end }}' "$backend" </dev/null | head -n 1)

# Where apply.py's stderr goes: it has every line with a username, and the log
# of the workflow run is public. The Ops Agent sends the journal on to Cloud
# Logging. A machine without systemd, such as a developer's, keeps stderr.
journal() {
  if command -v systemd-cat >/dev/null; then
    systemd-cat --identifier=manta-user-sync
  else
    cat >&2
  fi
}

echo "Starting the sync in a container from $image on the network $network"

# The settings go through a pipe that only docker reads, never on a command
# line, where `ps` on the VM would show the admin password.
#
# stderr goes through a pipe and stdout around it (file descriptor 3), so the
# script waits until the journal has taken every line before it exits.
set +e
{
  docker run --rm --interactive \
    --network "$network" \
    --env-file <(docker inspect --format '{{ range .Config.Env }}{{ println . }}{{ end }}' "$backend" </dev/null | grep '^KEYCLOAK_') \
    --volume "$JOB_DIR:/job:ro" \
    "$image" \
    uv run --no-sync python /job/apply.py "$@" 2>&1 >&3 | journal
  code=${PIPESTATUS[0]}
} 3>&1
set -e

if [ "$code" -ne 0 ]; then
  echo "::error::The sync ended with exit code $code. Its messages are above, and the lines that name a user are in the journal of this VM: sudo journalctl -t manta-user-sync --since '10 minutes ago'"
fi
exit "$code"
