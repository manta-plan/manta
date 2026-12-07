#!/usr/bin/env bash

# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

# Creates the user accounts listed in MANTA_USERS in the Keycloak realm. The
# keycloak service runs it in the container each time the container starts
# (post_start in compose-dev-services.yaml), after kcadm has logged in.
#
#   MANTA_USERS='alice:alice@example.org:<password>,bob:bob@example.org:<password>'
#
# One username:email:password per account, separated by commas. A username or
# an email cannot contain a colon or a comma, and a password cannot contain a
# comma. Unset or empty, the script creates nothing.
#
# An account that exists is kept and gets the listed password again, so a new
# password in MANTA_USERS applies at the next start, and the accounts return
# after a data reset. An account taken off the list stays in Keycloak.
#
# Passwords are never printed: the output names accounts by username only.
set -euo pipefail

KCADM=${KCADM:-/opt/keycloak/bin/kcadm.sh}

# fail <message>: reports a MANTA_USERS entry that cannot be used, and stops.
fail() {
  echo "MANTA_USERS: $1 Write each account as username:email:password, with commas between accounts." >&2
  exit 1
}

# check_entries <entry>...: stops at the first entry that is not a
# username:email:password, before any account is created.
check_entries() {
  local position=0 entry username email password
  for entry in "$@"; do
    position=$((position + 1))
    IFS=: read -r username email password <<<"$entry"
    if [ -z "$username" ] || [ -z "$email" ] || [ -z "$password" ]; then
      fail "account $position has no username, no email or no password."
    fi
    if [[ "$username" == *[[:space:]]* || "$email" == *[[:space:]]* ]]; then
      fail "account $position ('$username') has a space in its username or email."
    fi
    if [[ "$email" != *@* ]]; then
      fail "account $position ('$username') has '$email' as its email, which has no @."
    fi
  done
}

# user_exists <username>: whether the realm has a user with exactly this name.
user_exists() {
  local id
  id=$("$KCADM" get users -r "$KEYCLOAK_REALM" -q "username=$1" -q exact=true \
    --fields id --format csv --noquotes)
  [ -n "$id" ]
}

main() {
  if [ -z "${MANTA_USERS:-}" ]; then
    return 0
  fi
  : "${KEYCLOAK_REALM:?}"

  local entries entry username email password
  IFS=, read -ra entries <<<"$MANTA_USERS"
  check_entries "${entries[@]}"

  for entry in "${entries[@]}"; do
    IFS=: read -r username email password <<<"$entry"
    if user_exists "$username"; then
      echo "User '$username' exists, setting its password"
    else
      "$KCADM" create users -r "$KEYCLOAK_REALM" -s "username=$username" \
        -s "email=$email" -s emailVerified=true -s enabled=true
      echo "Created user '$username'"
    fi
    "$KCADM" set-password -r "$KEYCLOAK_REALM" --username "$username" \
      --new-password "$password"
  done
}

main "$@"
