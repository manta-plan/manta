#!/usr/bin/env bash

# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

# Lets AI assistants sign in to the MCP server through Keycloak: creates the
# client manta-mcp and its client scope mcp:read, or brings them up to date.
# compose-dev-services.yaml runs it inside the keycloak container on every
# start, after the step that signs kcadm in. It is the only definition of the
# two: manta-realm.json is imported into an empty database only.
#
# MCP_OAUTH_RESOURCE_URL is the public address of the MCP server, which the
# scope puts in the audience of every access token. When it is empty, or
# MCP_ENABLED is not true, no client is created and an existing one is disabled.
#
# It updates the client and the scope in place, because deleting either would
# also delete the consent that users have given.
#
# It always succeeds: a post_start step that fails stops `docker compose up`,
# and signing in from an assistant is not worth the whole app.

CLIENT_ID=manta-mcp
SCOPE=mcp:read
MAPPER=mcp-audience

kcadm() {
  /opt/keycloak/bin/kcadm.sh "$@" -r "$KEYCLOAK_REALM"
}

# Writes to the container's own output, because Compose does not show what a
# post_start step prints.
warn() {
  echo "WARNING: $*" | tee /proc/1/fd/2 >&2
}

# id_of <name> <endpoint> <name field>: the id of the entry with that name, or
# nothing. Fails when Keycloak does not answer.
id_of() {
  local entries id name
  entries=$(kcadm get "$2" --fields "id,$3" --format csv --noquotes) || return 1
  while IFS=, read -r id name; do
    if [ "$name" = "$1" ]; then
      echo "$id"
    fi
  done <<<"$entries"
}

# Without an id, for a mapper that is still to be created.
mapper_json() {
  cat <<JSON
{
  ${1:+"\"id\": \"$1\","}
  "name": "$MAPPER",
  "protocol": "openid-connect",
  "protocolMapper": "oidc-audience-mapper",
  "config": {
    "included.custom.audience": "$MCP_OAUTH_RESOURCE_URL",
    "access.token.claim": "true",
    "introspection.token.claim": "true",
    "id.token.claim": "false"
  }
}
JSON
}

scope_json() {
  cat <<JSON
{
  "name": "$SCOPE",
  "description": "Read access through the MCP server",
  "protocol": "openid-connect",
  "attributes": {
    "display.on.consent.screen": "true",
    "consent.screen.text": "Read your runs, their logs, and the playbooks in Manta. It cannot change anything.",
    "include.in.token.scope": "true"
  }
}
JSON
}

# The scope basic adds the user's id (sub) to the token. The scope roles is left
# out, because it can add other clients to the audience.
#
# Keycloak ignores the port of a redirect to localhost or 127.0.0.1, so the two
# entries without a port cover an assistant on the user's computer, which
# listens on a port of its own choice.
client_json() {
  cat <<JSON
{
  "clientId": "$CLIENT_ID",
  "name": "AI assistant",
  "description": "Assistants that users connect to the MCP server",
  "enabled": true,
  "protocol": "openid-connect",
  "publicClient": true,
  "bearerOnly": false,
  "consentRequired": true,
  "standardFlowEnabled": true,
  "implicitFlowEnabled": false,
  "directAccessGrantsEnabled": false,
  "serviceAccountsEnabled": false,
  "fullScopeAllowed": false,
  "redirectUris": [
    "http://localhost/callback",
    "http://127.0.0.1/callback",
    "https://claude.ai/api/mcp/auth_callback"
  ],
  "webOrigins": [],
  "defaultClientScopes": ["basic", "$SCOPE"],
  "optionalClientScopes": [],
  "attributes": {
    "pkce.code.challenge.method": "S256",
    "access.token.lifespan": "300",
    "oauth2.device.authorization.grant.enabled": "false",
    "oidc.ciba.grant.enabled": "false",
    "standard.token.exchange.enabled": "false"
  }
}
JSON
}

# Creates or updates the scope and prints its id.
configure_scope() {
  local scope mapper
  scope=$(id_of "$SCOPE" client-scopes name) || return 1
  if [ -z "$scope" ]; then
    scope=$(scope_json | kcadm create client-scopes -f - -i) || return 1
  else
    scope_json | kcadm update "client-scopes/$scope" -f - || return 1
  fi

  local mappers="client-scopes/$scope/protocol-mappers/models"
  mapper=$(id_of "$MAPPER" "$mappers" name) || return 1
  if [ -z "$mapper" ]; then
    mapper_json | kcadm create "$mappers" -f - || return 1
  else
    mapper_json "$mapper" | kcadm update "$mappers/$mapper" -f - || return 1
  fi
  echo "$scope"
}

# configure_client <id of the existing client, or nothing> <id of the scope>
# Keycloak ignores the scopes in an update of a client, so an existing client
# gets the scope by a call of its own.
configure_client() {
  if [ -z "$1" ]; then
    client_json | kcadm create clients -f -
  else
    client_json | kcadm update "clients/$1" -f - &&
      kcadm update "clients/$1/default-client-scopes/$2" -n -b '{}'
  fi
}

# Takes the scope offline_access out of what Keycloak advertises. An assistant
# such as Claude Code asks for it when it is listed, and Keycloak then refuses the
# whole sign-in, because the client may not have it: with it, an assistant could
# stay signed in for longer than the user's session.
hide_offline_access() {
  local scope
  scope=$(id_of offline_access client-scopes name) || return 1
  if [ -n "$scope" ]; then
    kcadm update "client-scopes/$scope" \
      -s 'attributes."include.in.openid.provider.metadata"=false'
  fi
}

main() {
  local client scope wanted=false
  if [ "${MCP_ENABLED,,}" = true ] && [ -n "$MCP_OAUTH_RESOURCE_URL" ]; then
    wanted=true
  fi
  if [ "$wanted" = true ] && ! [[ "$MCP_OAUTH_RESOURCE_URL" =~ ^https?://[^[:space:]\"\\]+$ ]]; then
    warn "MCP_OAUTH_RESOURCE_URL is not an http or https address: $MCP_OAUTH_RESOURCE_URL. AI assistants cannot sign in through Keycloak until it is the public address of the MCP server, such as https://app.example.org/v1/mcp."
    wanted=false
  fi

  client=$(id_of "$CLIENT_ID" "clients?clientId=$CLIENT_ID" clientId) || return 1
  if [ "$wanted" = true ]; then
    scope=$(configure_scope) || return 1
    configure_client "$client" "$scope" || return 1
    hide_offline_access
  elif [ -n "$client" ]; then
    kcadm update "clients/$client" -s enabled=false
  fi
}

main || warn "Could not set up the Keycloak client $CLIENT_ID, so AI assistants may be unable to sign in through Keycloak. Restarting the stack tries again."
exit 0
