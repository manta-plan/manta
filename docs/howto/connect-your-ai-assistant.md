---
tags:
  - App users
description: Let your own AI assistant or coding tool read your runs and playbooks in Manta, through MCP and a personal access token.
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Connect your own AI assistant

This guide shows how to connect an AI assistant that you already use to Manta, so that it can answer questions such as "Why did my last run fail?".
The assistant connects through the Model Context Protocol (MCP).
You can let it in with an access token that you create, or by [signing in to Manta](#sign-in-instead-of-using-a-token) from the assistant where your administrator has set that up.
You need an account that is not a guest account, on an instance whose administrator has turned MCP on.
When MCP is off, the home screen has no **Access tokens** page.

!!! warning "Your assistant sends what it reads to its own provider"

    Manta cannot control what that provider does with the names, settings, and logs of your runs.
    Check that your organisation allows it before you connect.

## Create an access token

1. On the home screen, open **Access tokens**.
2. Enter a name that tells you where you use the token, such as "Laptop", then create it.
3. Copy the token now.
   Manta shows it only once.

Treat the token like a password: whoever has it can read your runs until it stops working.
It cannot change anything in Manta.
A token lasts 7 days.
After that, create a new one and enter it in your assistant.

## Add Manta to your assistant

Your assistant needs the address of the MCP server, which the **Access tokens** page shows, and the token as a bearer token in the `Authorization` header.
In [Claude Code](https://code.claude.com/docs/en/mcp), for example, run this with your own address and with the token in `MANTA_TOKEN`:

```bash
claude mcp add --transport http manta https://<your-instance>/v1/mcp \
  --header "Authorization: Bearer $MANTA_TOKEN"
```

For another assistant, look for how it adds a remote MCP server with a header.
An assistant that runs on its provider's servers can only reach an instance that is open to the internet.

## Sign in instead of using a token

!!! warning "Not on a deployed instance yet"

    Currently this works only on a Manta that runs on your own computer, because the sign-in service, Keycloak, cannot be reached from outside a deployed instance.
    Use an access token there.
    [Issue #331](https://github.com/manta-plan/manta/issues/331) tracks the work that signing in needs.

An assistant that supports OAuth can open Manta's sign-in page in your browser, so you copy no token.
Give the assistant the address of the MCP server and the client ID `manta-mcp`.
There is no client secret, so leave that field empty.

In Claude Code, for example, add Manta with your own address:

```bash
claude mcp add --transport http --client-id manta-mcp --callback-port 3118 \
  manta https://<your-instance>/v1/mcp
```

The browser returns to Claude Code on the port in `--callback-port`, which can be any free port on your computer.
This command follows the [documentation of Claude Code](https://code.claude.com/docs/en/mcp#use-pre-configured-oauth-credentials), but we have not tried it with Manta yet.

Then sign in:

1. In Claude Code, enter `/mcp`, select `manta`, and start the sign-in.
2. In the browser, sign in with the username and password that you use in the web app.
   Manta knows your account only after you have signed in to the web app once.
3. Check that the page asks to grant access to **AI assistant**, then select **Yes**.

Only select **Yes** if you started the sign-in yourself.
Manta remembers your answer, so it does not ask again when you connect another assistant.
You sign in again after 7 days at the latest.

Manta accepts a sign-in from an assistant on your computer and from Claude on the web, which also has to reach your instance over the internet.
Currently it does not accept one from ChatGPT.
Access tokens keep working, so you can use either.

## What the assistant can do

The assistant can only read, and only what you can see yourself:

- your runs, with their status, steps, and logs
- the playbooks and their settings
- the documentation of Manta and PyPSA, when the instance has the AI chat on

Manta removes storage addresses and text that looks like a password or a key from what it returns about a run or a playbook.
It also limits how many calls you can make in a minute.

## Disconnect the assistant

If the assistant uses an access token, revoke the token on the **Access tokens** page.
It stops working at once.

If you signed in from the assistant, withdraw the access in Keycloak:

1. Open the account page of Keycloak, which is `http://localhost:8080/realms/manta/account` for a Manta on your own computer.
2. Under **Applications**, open **AI assistant**, then select **Remove access**.

Every assistant that you signed in from loses access within 5 minutes.
Signing out of the web app does not disconnect an assistant.

You have now connected your assistant to Manta, and you know what it can read and how to disconnect it.
