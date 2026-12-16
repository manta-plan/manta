#!/usr/bin/env bash

# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

# Prepares the hosting project and makes sure the VM exists and is running.
# Every step skips what is already there, so this is safe to re-run.
#
#   1. Enables the Compute Engine API.
#   2. Creates the firewall rules for the network tag `manta`.
#   3. Creates the VM with a static external IP, unless it already exists.
#      An existing VM keeps its machine type and its boot disk. The boot disk
#      type follows the machine series, unless GCP_BOOT_DISK_TYPE sets it.
#
# A new VM runs as the monitoring service account ($VM_SERVICE_ACCOUNT, by
# default manta-vm-monitoring in the hosting project), which someone who
# administers IAM there creates once, by hand. An existing VM keeps the
# identity it has, so one created without a service account sends no logs or
# metrics until it gets one. docs/contributing/test-deployment.md has both, under "Monitoring".
#
# Writes `created` (true/false) and `ip` to $GITHUB_OUTPUT.
set -euo pipefail

: "${GCP_PROJECT:?}" "${GCP_ZONE:?}" "${GCP_MACHINE_TYPE:?}" "${VM_NAME:?}"

# The machine type this deployment asked for by name, empty when it uses the
# default. GCP_MACHINE_TYPE is always set, and only used to create the VM.
MACHINE_TYPE_INPUT=${MACHINE_TYPE_INPUT:-}
VM_SERVICE_ACCOUNT=${VM_SERVICE_ACCOUNT:-manta-vm-monitoring@${GCP_PROJECT}.iam.gserviceaccount.com}
NETWORK=${GCP_NETWORK:-default}
IMAGE_FAMILY=${GCP_IMAGE_FAMILY:-debian-13}
# The disk size this deployment asked for, in GB, empty when it uses the
# default. As MACHINE_TYPE_INPUT, it only applies to a new VM.
DISK_SIZE_GB_INPUT=${DISK_SIZE_GB_INPUT:-}
# The default 10 GB cannot hold the images the stack runs (the PyPSA block
# image alone is several GB), and model runs write their outputs to this disk
# too, so leave plenty of headroom.
BOOT_DISK_SIZE=${GCP_BOOT_DISK_SIZE:-${DISK_SIZE_GB_INPUT:-100}GB}

# boot_disk_type <machine type>
# Prints the boot disk type the machine type accepts. The series listed are
# the first and second generation, which take Persistent Disk. Every later
# series takes only Hyperdisk, so a new series needs no change here. So does
# a bare metal type of any series, such as c3-standard-192-metal.
boot_disk_type() {
  case "$1" in
    *-metal) echo hyperdisk-balanced ;;
    e2-* | n1-* | f1-* | g1-* | custom-* | n2-* | n2d-* | t2d-* | t2a-* | c2-* | c2d-* | c3-* | c3d-* | h3-* | z3-* | m1-* | m2-* | m3-* | a2-* | g2-*)
      echo pd-balanced
      ;;
    *) echo hyperdisk-balanced ;;
  esac
}

BOOT_DISK_TYPE=${GCP_BOOT_DISK_TYPE:-$(boot_disk_type "$GCP_MACHINE_TYPE")}
TAG=manta
ADDRESS="${VM_NAME}-ip"
REGION=${GCP_ZONE%-*}

g() { gcloud --project "$GCP_PROJECT" --quiet "$@"; }

# Enabling an API needs roles/serviceusage.serviceUsageAdmin, so it is only
# attempted where the API is off: a project that already uses Compute Engine
# does not need that role.
if probe=$(g compute zones describe "$GCP_ZONE" --format='value(name)' 2>&1); then
  echo "==> The Compute Engine API is enabled in $GCP_PROJECT"
elif grep -q 'has not been used in project .* or it is disabled' <<<"$probe"; then
  echo "==> Enabling the Compute Engine API in $GCP_PROJECT"
  g services enable compute.googleapis.com
else
  echo "$probe" >&2
  exit 1
fi

# ensure_firewall_rule <name> <flags for `firewall-rules create`>...
ensure_firewall_rule() {
  local name=$1
  shift
  if g compute firewall-rules describe "$name" >/dev/null 2>&1; then
    echo "==> Firewall rule $name already exists"
  else
    echo "==> Creating firewall rule $name"
    g compute firewall-rules create "$name" \
      --network "$NETWORK" --direction INGRESS --target-tags "$TAG" "$@"
  fi
}

ensure_firewall_rule manta-allow-ssh \
  --allow tcp:22 --source-ranges 0.0.0.0/0 \
  --description "SSH to Manta instances, used by the deploy workflow"
# Only the frontend's Caddy is reachable: 443 for the site, 80 for Let's
# Encrypt's HTTP challenge and the redirect to HTTPS. The stack publishes
# other ports on the VM (Postgres, Keycloak, Prefect, S3, the backend), all
# with default credentials: never open those.
#
# A project set up before Caddy served HTTPS also has manta-allow-lb (port 80
# from the old load balancer only). It is harmless and can be deleted.
ensure_firewall_rule manta-allow-web \
  --allow tcp:80,tcp:443 --source-ranges 0.0.0.0/0 \
  --description "HTTP and HTTPS to the frontend (Caddy) of Manta instances"

# The service account is last, because `read` cannot tell an empty field in the
# middle from the gap between two fields.
if described=$(g compute instances describe "$VM_NAME" --zone "$GCP_ZONE" --format='value(status,machineType,disks[0].diskSizeGb,serviceAccounts[0].email)' 2>/dev/null); then
  created=false
  read -r status machine_type disk_size_gb service_account <<<"$described"
  machine_type=${machine_type##*/}
  echo "==> VM $VM_NAME already exists ($status, $machine_type, $disk_size_gb GB)"
  if [ -z "$service_account" ]; then
    echo "::warning::VM $VM_NAME has no service account, so this deployment sets up no monitoring on it. To add one, see docs/contributing/test-deployment.md, under \"Monitoring\"."
  fi
  if [ -n "$MACHINE_TYPE_INPUT" ] && [ "$MACHINE_TYPE_INPUT" != "$machine_type" ]; then
    echo "::warning::VM $VM_NAME already exists as $machine_type, so machine_type $MACHINE_TYPE_INPUT was not applied. To change it, stop the VM and edit its machine type in GCP."
  fi
  if [ -n "$DISK_SIZE_GB_INPUT" ] && [ "$DISK_SIZE_GB_INPUT" != "$disk_size_gb" ]; then
    echo "::warning::VM $VM_NAME already exists with a boot disk of $disk_size_gb GB, so disk_size_gb $DISK_SIZE_GB_INPUT was not applied. To change it, resize the disk in GCP, which can only make it larger."
  fi
  case "$status" in
    TERMINATED) g compute instances start "$VM_NAME" --zone "$GCP_ZONE" ;;
    SUSPENDED) g compute instances resume "$VM_NAME" --zone "$GCP_ZONE" ;;
  esac
else
  created=true
  if ! g compute addresses describe "$ADDRESS" --region "$REGION" >/dev/null 2>&1; then
    echo "==> Reserving static IP $ADDRESS"
    g compute addresses create "$ADDRESS" --region "$REGION"
  fi
  address=$(g compute addresses describe "$ADDRESS" --region "$REGION" --format='value(address)')

  echo "==> Creating VM $VM_NAME ($GCP_MACHINE_TYPE, $IMAGE_FAMILY, $BOOT_DISK_SIZE $BOOT_DISK_TYPE) at $address"
  # OS Login lets the deploy identity SSH in with an IAM role alone. The
  # cloud-platform scope leaves the service account's IAM roles to decide what
  # the VM may do: write logs and metrics, and call Vertex AI for the chat
  # where the project grants roles/aiplatform.user. Those roles are the only
  # GCP credentials a compromised instance holds.
  g compute instances create "$VM_NAME" \
    --zone "$GCP_ZONE" \
    --machine-type "$GCP_MACHINE_TYPE" \
    --image-family "$IMAGE_FAMILY" \
    --image-project debian-cloud \
    --boot-disk-size "$BOOT_DISK_SIZE" \
    --boot-disk-type "$BOOT_DISK_TYPE" \
    --network "$NETWORK" \
    --address "$address" \
    --tags "$TAG" \
    --labels app=manta \
    --metadata enable-oslogin=TRUE \
    --service-account "$VM_SERVICE_ACCOUNT" \
    --scopes cloud-platform
fi

# Read back from the VM rather than the reserved address, so a VM that was
# created by hand also works.
ip=$(g compute instances describe "$VM_NAME" --zone "$GCP_ZONE" \
  --format='value(networkInterfaces[0].accessConfigs[0].natIP)')
if [ -z "$ip" ]; then
  echo "::error::VM $VM_NAME has no external IP, so its DNS record has nothing to point at."
  exit 1
fi
echo "==> VM $VM_NAME is at $ip"

{
  echo "created=$created"
  echo "ip=$ip"
} >>"${GITHUB_OUTPUT:-/dev/null}"
