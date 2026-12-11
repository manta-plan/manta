#!/usr/bin/env bash

# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

# Checks the optional inputs of the Deploy workflow that set an instance's
# limits, its number of backend workers and its disk size, before anything is
# built or created.
#
#   ALL_INPUTS='<json>' scripts/deploy/check-setting-inputs.sh
#
# ALL_INPUTS is the workflow's `inputs` context as JSON. An input that is empty
# or absent passes: the instance then uses a GitHub variable of the same name
# in capitals, or the default in backend/.env. An input that is filled in must
# be a number the setting accepts, because a wrong value would otherwise only
# fail once the stack starts on the VM.
#
# Prints each input that is filled in, and adds them to the job summary.
#
# The defaults in backend/.env are for one machine type. When GCP_MACHINE_TYPE
# names another, the run gets a notice that lists the inputs whose default
# depends on the machine and that are empty.
set -euo pipefail

: "${ALL_INPUTS:?}"

# Settings that take a whole number, where 0 switches a limit off.
WHOLE_OR_ZERO=(
  manta_block_memory_limit_mb
  datarecord_session_memory_limit_mb
)
# Settings that take a whole number above 0.
WHOLE=(
  disk_size_gb
  manta_max_concurrent_playbook_runs
  manta_max_concurrent_runs_per_user
  guest_logins_per_client_per_hour
  guest_logins_per_hour
  manta_block_timeout_seconds
  manta_playbook_timeout_seconds
  datarecord_session_max_idle_minutes
  app_workers
)
# Settings that take a number with or without decimals, where 0 switches a
# limit off.
DECIMAL_OR_ZERO=(
  manta_block_cpu_limit
  datarecord_session_cpu_limit
)

# The machine type that the defaults in backend/.env are for, and the inputs
# whose default depends on it.
DEFAULTS_ARE_FOR=c4-highmem-4
SIZED_FOR_THE_MACHINE=(
  manta_block_memory_limit_mb
  manta_block_cpu_limit
  datarecord_session_cpu_limit
  manta_max_concurrent_playbook_runs
  manta_max_concurrent_runs_per_user
  guest_logins_per_hour
  app_workers
)

failed=0
filled=()

# input <name>: the value of the input, or nothing.
input() {
  jq -r --arg name "$1" '.[$name] // empty' <<<"$ALL_INPUTS"
}

# check <name> <pattern> <what the setting accepts>
check() {
  local name=$1 pattern=$2 accepts=$3 value
  value=$(input "$name")
  [ -n "$value" ] || return 0
  if [[ "$value" =~ $pattern ]]; then
    filled+=("$name=$value")
  else
    echo "::error::The $name input is '$value', which is not $accepts. Leave the input empty to use the default."
    failed=1
  fi
}

for name in "${WHOLE_OR_ZERO[@]}"; do
  check "$name" '^[0-9]+$' "a whole number. Write digits only, such as 12288, or 0 for no limit"
done
for name in "${WHOLE[@]}"; do
  check "$name" '^0*[1-9][0-9]*$' "a whole number above 0. Write digits only, such as 500"
done
for name in "${DECIMAL_OR_ZERO[@]}"; do
  check "$name" '^[0-9]+(\.[0-9]+)?$' "a number. Write digits with an optional decimal part, such as 4 or 2.5, or 0 for no limit"
done

# Only when both are filled in: the provisioner on the VM checks the pair again,
# with the default for the one that is empty.
block=$(input manta_block_timeout_seconds)
playbook=$(input manta_playbook_timeout_seconds)
if [ "$failed" -eq 0 ] && [ -n "$block" ] && [ -n "$playbook" ] && [ "$playbook" -le "$block" ]; then
  echo "::error::The manta_playbook_timeout_seconds input ($playbook) must be larger than the manta_block_timeout_seconds input ($block), because the playbook timeout covers every step of a playbook."
  failed=1
fi

[ "$failed" -eq 0 ] || exit 1

machine=${GCP_MACHINE_TYPE:-}
if [ -n "$machine" ] && [ "$machine" != "$DEFAULTS_ARE_FOR" ]; then
  left_empty=()
  for name in "${SIZED_FOR_THE_MACHINE[@]}"; do
    [ -n "$(input "$name")" ] || left_empty+=("$name")
  done
  if [ "${#left_empty[@]}" -gt 0 ]; then
    echo "::notice::The defaults of the limits in backend/.env are for a $DEFAULTS_ARE_FOR, and this run names a $machine. Consider a value for each of these inputs, unless a GitHub variable of the VM's environment sets it already: ${left_empty[*]}."
  fi
fi

if [ "${#filled[@]}" -eq 0 ]; then
  echo "No setting input is filled in, so the instance uses its GitHub variables and the defaults in backend/.env."
  exit 0
fi

echo "Settings from the inputs of this run:"
printf '  %s\n' "${filled[@]}"
{
  echo "### Settings from the inputs of this run"
  echo
  echo "| Input | Value |"
  echo "| --- | --- |"
  for entry in "${filled[@]}"; do
    echo "| \`${entry%%=*}\` | \`${entry#*=}\` |"
  done
  echo
  echo "These apply to this deployment only. The next deployment that leaves an input empty goes back to the GitHub variable of the same name, or to the default in \`backend/.env\`."
} >>"${GITHUB_STEP_SUMMARY:-/dev/null}"
