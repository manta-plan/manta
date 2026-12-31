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
The assistant connects through the Model Context Protocol (MCP) and signs in with an access token that you create.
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
It cannot change anything in Manta by itself.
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
An assistant that can only sign in through OAuth cannot connect yet.
An assistant that runs on its provider's servers can only reach an instance that is open to the internet.

## What the assistant can do

The assistant reads only what you can see yourself:

- your projects, with their data records and scenarios
- your runs, with their status, steps, and logs
- the playbooks and their settings
- the documentation of Manta and PyPSA, when the instance has the AI chat on

Manta removes storage addresses and text that looks like a password or a key from what it returns about a run or a playbook.
It also limits how many calls you can make in a minute.

## Let the assistant propose changes

When the administrator has turned this on, the **Access tokens** page has a box **May propose changes**, which is off unless you tick it.
An assistant with such a token can propose a run or a dashboard, but nothing changes until you accept the proposal in Manta:

1. Open the proposals from the number at the top of the page.
   It is there while a proposal waits for you.
2. Review the whole change, with every input and setting.
3. Accept or reject it.

A proposal expires after 24 hours.
What you confirm in the assistant itself does not count, so accept only a change that you asked for and have read.

## Disconnect the assistant

On the **Access tokens** page, revoke the token.
It stops working at once.

You have now connected your assistant to Manta, and you know what it can read and how to disconnect it.
