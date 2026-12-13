<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# User guide

This guide names the stages an energy system study moves through in Manta and lists what the web app currently supports in each stage.
It is for modellers who use the Manta web app.
The web app supports every stage, some only in part.

## What the web app supports today

A project is one study, which moves through seven stages from signing in to sharing the results.
For more detail on these stages, see [How a project works in Manta](how-a-project-works.md).
The table below shows the current functionality for each stage and lists the milestones that track future functionality.

| Stage                    | What you can do today                                                                                                                                                                                                      | Tracked in                                                                                                                                                                |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign in                  | You sign in with a username and password. You sign out from the **Projects** page.                                                                                                                                         | [M2.3](https://github.com/manta-plan/manta/milestone/9)                                                                                                                   |
| Create or open a project | The **Projects** page lists your projects. You create a project with a name, a description, and a data record, and you open, rename, or remove a project.                                                                  | [M2.3](https://github.com/manta-plan/manta/milestone/9), [M3](https://github.com/manta-plan/manta/milestone/1)                                                            |
| Bring in a model         | When you create a project, you pick a data record that an administrator has added to the **Data Catalog**. Currently, you cannot upload a model of your own.                                                              | [M2.2](https://github.com/manta-plan/manta/milestone/8), [M3](https://github.com/manta-plan/manta/milestone/1)                                                            |
| Model                    | You view the model's network on a map, browse its components and their values, and view the scenarios that come with the data record. Currently, you cannot define a scenario of your own.                                                                   | [M2.3](https://github.com/manta-plan/manta/milestone/9), [M4](https://github.com/manta-plan/manta/milestone/2)                                                            |
| Run                      | You pick a data record and a playbook, adjust the playbook's settings, and start a run once Manta has checked them. The run starts from the saved scenario that you pick, or from the base case if you pick none. You follow its status and log. | [M2.1](https://github.com/manta-plan/manta/milestone/7), [M2.2](https://github.com/manta-plan/manta/milestone/8), [M2.3](https://github.com/manta-plan/manta/milestone/9) |
| Inspect                  | You select a run and view its results and inputs, in the same views as the Model stage.                                                                                                                                    | [M2.2](https://github.com/manta-plan/manta/milestone/8), [M2.3](https://github.com/manta-plan/manta/milestone/9), [M4](https://github.com/manta-plan/manta/milestone/2)   |
| Analyse                  | You build dashboards of tabs and elements over a run's results, compare a dashboard, tab, or element with another run, and freeze a dashboard. Dashboards and the elements you save are stored with your project, so you see them from any browser. You can save every tab of a frozen dashboard as a PDF. | [M2.3](https://github.com/manta-plan/manta/milestone/9), [M4](https://github.com/manta-plan/manta/milestone/2)                                                            |

## Next steps

- [Manta's purpose](purpose.md) states the problem Manta answers and the reasons for building Manta around a community.
- [How a project works in Manta](how-a-project-works.md) describes a study from model to results and the kinds of analysis a playbook runs.
- [Users and scope](scope.md) describes Manta's target users and target deployments, and how they influence its design.
- [Concepts](concepts.md) defines each term this guide uses.
- [Playbooks and blocks](playbooks.md) explains what a playbook is made of and how Manta runs one.
- [Start and follow a run](../howto/start-and-follow-a-run.md) shows how to start a run in the web app.
