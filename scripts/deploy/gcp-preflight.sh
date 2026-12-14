#!/usr/bin/env bash

# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

# Lists which of the permissions a deployment needs the current identity is
# missing, in the hosting project and in the project of the DNS zone. Changes
# nothing, so it is safe to run at any time, also locally:
#
#   GCP_PROJECT=my-project GCP_DNS_PROJECT=paros-491610 scripts/deploy/gcp-preflight.sh
#
# Also checks that the identity may create a VM that runs as the monitoring
# service account ($VM_SERVICE_ACCOUNT, by default manta-vm-monitoring in the
# hosting project). With VM_NAME and GCP_ZONE set, as in the Deploy workflow,
# that check is skipped when the VM already exists: an existing VM keeps the
# identity it has.
#
# The roles that grant these are listed in the comments below.
set -euo pipefail

: "${GCP_PROJECT:?}" "${GCP_DNS_PROJECT:?}"

VM_SERVICE_ACCOUNT=${VM_SERVICE_ACCOUNT:-manta-vm-monitoring@${GCP_PROJECT}.iam.gserviceaccount.com}

# roles/compute.instanceAdmin.v1, roles/compute.publicIpAdmin,
# roles/compute.securityAdmin and roles/compute.osAdminLogin.
# serviceusage.services.enable is left out: it is only needed in a project
# where the Compute Engine API is still off.
HOSTING_PERMISSIONS=(
  compute.zones.get
  compute.machineTypes.get
  compute.instances.create
  compute.instances.get
  compute.instances.start
  compute.instances.setMetadata
  compute.instances.setTags
  compute.instances.setLabels
  compute.instances.setServiceAccount
  compute.disks.create
  compute.addresses.create
  compute.addresses.get
  compute.addresses.use
  compute.subnetworks.use
  compute.subnetworks.useExternalIp
  compute.firewalls.create
  compute.firewalls.get
  compute.networks.updatePolicy
  compute.instances.osAdminLogin
)

# roles/dns.admin, or a custom role with only these.
DNS_PERMISSIONS=(
  dns.managedZones.list
  dns.resourceRecordSets.list
  dns.resourceRecordSets.create
  dns.changes.create
  dns.changes.get
)

account=$(gcloud config get-value account 2>/dev/null)
token=$(gcloud auth print-access-token)
echo "Authenticated as ${account:-unknown}"

missing=0
unchecked=0

# check <project> <permission>...
check() {
  local project=$1
  shift
  local body response granted permission

  echo
  echo "Permissions in $project:"
  body=$(printf '%s\n' "$@" | jq -R . | jq -sc '{permissions: .}')
  if ! response=$(curl -sS --fail-with-body -X POST \
    -H "Authorization: Bearer $token" \
    -H "Content-Type: application/json" \
    -d "$body" \
    "https://cloudresourcemanager.googleapis.com/v1/projects/${project}:testIamPermissions"); then
    # Typically the Cloud Resource Manager API being disabled in the service
    # account's own project. Not fatal: a missing permission still fails the
    # step that needs it, just one at a time.
    echo "::warning::Could not check the permissions in $project: $(jq -r '.error.message // .' <<<"$response" 2>/dev/null || echo "$response")"
    unchecked=1
    return 0
  fi

  granted=$(jq -r '.permissions[]?' <<<"$response")
  for permission in "$@"; do
    if grep -qxF "$permission" <<<"$granted"; then
      echo "  ok       $permission"
    else
      echo "  MISSING  $permission"
      missing=1
    fi
  done
}

# Granted by roles/iam.serviceAccountUser on the service account itself, one of
# the grants of the one-time setup in docs/contributing/test-deployment.md, under "Monitoring".
check_vm_service_account() {
  local response status

  echo
  echo "Service account for new VMs, $VM_SERVICE_ACCOUNT:"
  if [ -n "${VM_NAME:-}" ] && [ -n "${GCP_ZONE:-}" ] &&
    gcloud --project "$GCP_PROJECT" --quiet compute instances describe "$VM_NAME" \
      --zone "$GCP_ZONE" --format='value(name)' >/dev/null 2>&1; then
    echo "  skipped  $VM_NAME already exists and keeps its identity"
    return 0
  fi

  if ! response=$(curl -sS -X POST -w '\n%{http_code}' \
    -H "Authorization: Bearer $token" \
    -H "Content-Type: application/json" \
    -d '{"permissions": ["iam.serviceAccounts.actAs"]}' \
    "https://iam.googleapis.com/v1/projects/${GCP_PROJECT}/serviceAccounts/${VM_SERVICE_ACCOUNT}:testIamPermissions"); then
    echo "::warning::Could not check $VM_SERVICE_ACCOUNT: the IAM API did not answer."
    unchecked=1
    return 0
  fi
  status=${response##*$'\n'}
  response=${response%$'\n'*}

  case "$status" in
    200)
      if jq -e '.permissions // [] | index("iam.serviceAccounts.actAs")' <<<"$response" >/dev/null; then
        echo "  ok       iam.serviceAccounts.actAs"
      else
        echo "  MISSING  iam.serviceAccounts.actAs"
        echo "::error::$account may not create a VM that runs as $VM_SERVICE_ACCOUNT. Someone who administers IAM in $GCP_PROJECT has to prepare the project once, with the commands in docs/contributing/test-deployment.md, under \"Monitoring\" > \"Prepare a project\"."
        missing=1
      fi
      ;;
    404)
      echo "  MISSING  the service account itself"
      echo "::error::$VM_SERVICE_ACCOUNT does not exist, so a new VM would have no identity to send logs and metrics with. Someone who administers IAM in $GCP_PROJECT has to prepare the project once, with the commands in docs/contributing/test-deployment.md, under \"Monitoring\" > \"Prepare a project\"."
      missing=1
      ;;
    *)
      # Typically the IAM API being disabled in the service account's own
      # project. Not fatal, for the same reason as in check.
      echo "::warning::Could not check $VM_SERVICE_ACCOUNT (HTTP $status): $(jq -r '.error.message // .' <<<"$response" 2>/dev/null || echo "$response")"
      unchecked=1
      ;;
  esac
}

check "$GCP_PROJECT" "${HOSTING_PERMISSIONS[@]}"
check "$GCP_DNS_PROJECT" "${DNS_PERMISSIONS[@]}"
check_vm_service_account

echo
if [ "$missing" -ne 0 ]; then
  echo "::error::$account is missing permissions (see the lists above). The roles to grant are listed in the comments of scripts/deploy/gcp-preflight.sh."
  exit 1
fi
if [ "$unchecked" -ne 0 ]; then
  echo "Some permissions could not be checked (see the warnings above), so they are unverified."
else
  echo "All checked permissions are granted."
fi
