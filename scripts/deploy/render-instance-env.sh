#!/usr/bin/env bash

# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

# Prints an instance's settings as a Compose env file, for the Deploy workflow
# to write to /etc/manta/instance.env on the VM.
#
#   ALL_SECRETS='<json>' ALL_VARS='<json>' [ALL_INPUTS='<json>'] \
#     scripts/deploy/render-instance-env.sh
#
# ALL_SECRETS, ALL_VARS and ALL_INPUTS are the workflow's `secrets`, `vars` and
# `inputs` contexts as JSON. Only the names in instance-env.list are read from
# them: an input that is filled in first, then a secret, then a variable. A
# name that is set in none of them is left out. The values are printed, so run
# this only where the output goes to the VM and not to a log.
set -euo pipefail

: "${ALL_SECRETS:?}" "${ALL_VARS:?}"
ALL_INPUTS=${ALL_INPUTS:-"{}"}

list="$(dirname "$0")/instance-env.list"

# lookup <json> <name>: the value of <name> in the JSON object, whatever the
# case of its key, or nothing.
lookup() {
  jq -r --arg name "$2" 'with_entries(.key |= ascii_upcase) | .[$name] // empty' <<<"$1"
}

while IFS= read -r name; do
  case $name in '' | '#'*) continue ;; esac
  if ! [[ "$name" =~ ^[A-Z][A-Z0-9_]*$ ]]; then
    echo "::error::instance-env.list has \"$name\", which is not an environment variable name in capitals." >&2
    exit 1
  fi
  value=$(lookup "$ALL_INPUTS" "$name")
  [ -n "$value" ] || value=$(lookup "$ALL_SECRETS" "$name")
  [ -n "$value" ] || value=$(lookup "$ALL_VARS" "$name")
  [ -n "$value" ] || continue
  # Single quotes make Compose read the value literally, so a value cannot hold
  # one, or a line break, which would end the line.
  if [[ "$value" == *"'"* || "$value" == *$'\n'* ]]; then
    echo "::error::$name must not contain a single quote or a line break." >&2
    exit 1
  fi
  printf "%s='%s'\n" "$name" "$value"
done <"$list"
