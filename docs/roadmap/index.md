<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Roadmap

These pages state what Manta does today, what we plan to add, and which design questions are still open.
They are for everyone who wants to know where Manta is going and require no knowledge of code.
Our [website](https://manta-plan.org/#roadmap) has the high-level roadmap.
The [milestones](https://github.com/manta-plan/manta/milestones) on GitHub have the dates.

## What the web app supports today

A project is one study, which moves through seven stages from signing in to sharing the results.
For more detail on these stages, see [How a project works in Manta](../user-guide/how-a-project-works.md).
The table below shows the current functionality for each stage and what we plan to add to it.
Each plan links the issue that tracks it.
The issue names its milestone.

| Stage                    | What you can do today | What we plan |
| ------------------------ | --------------------- | ------------ |
| Sign in                  | You sign in with a username and password, or continue as a guest where the instance allows it. You sign out with **Log out** on the **Projects** or the **Data Catalogue** page. | We plan to add sign-in through the identity provider that your organisation already runs ([#273](https://github.com/manta-plan/manta/issues/273)) and access to a project by role ([#125](https://github.com/manta-plan/manta/issues/125)). |
| Create or open a project | The **Projects** page lists your projects. You create a project with a name and a description. You open, rename, or remove a project. | We plan to let the members of an organisation share models and scenarios and work on them together ([#20](https://github.com/manta-plan/manta/issues/20)). |
| Bring in a model         | When you first sign in, Manta can create **Croatia & Slovenia future energy plan** with a copy of each example data record. A project that you create starts with no data record. The **Data Catalogue** page lists the data records of your projects. Currently, you cannot upload a model of your own. | We plan to let you upload a PyPSA model of your own as a file ([#97](https://github.com/manta-plan/manta/issues/97)), fetch your own data from storage such as S3 ([#107](https://github.com/manta-plan/manta/issues/107)), and pick a dataset that an earlier study validated ([#105](https://github.com/manta-plan/manta/issues/105)). |
| Model                    | You view the model's network on a map, browse its components and their values, and view the scenarios that come with the data record. You draft a scenario of your own that changes values and save it to the project. Currently, a scenario cannot add an entity. | We plan to decide how scenarios work ([#363](https://github.com/manta-plan/manta/issues/363)), build and edit a model in the web app ([#11](https://github.com/manta-plan/manta/issues/11)), and define a batch of scenarios for a sensitivity analysis ([#3](https://github.com/manta-plan/manta/issues/3)). |
| Run                      | You pick a playbook, adjust its settings, and start a run once Manta has checked them. The run starts from the saved scenario that you pick, or from the base case if you pick none. The run uses the data record that the project shows. You follow its status and log, and see its steps as a flow. | We plan to show the steps of a nested playbook in that flow ([#490](https://github.com/manta-plan/manta/issues/490)) and to check the settings as you change them ([#489](https://github.com/manta-plan/manta/issues/489)). After that, we plan to let you run a finished run again ([#742](https://github.com/manta-plan/manta/issues/742)) and arrange blocks into playbooks of your own ([#18](https://github.com/manta-plan/manta/issues/18)). |
| Inspect                  | You view a run's results and inputs in the same views as the Model stage. You can [open published results from the Run stage](../howto/start-and-follow-a-run.md#open-a-runs-results) and follow the run's name back to its details. | We plan to let you export results in standard formats such as CSV ([#100](https://github.com/manta-plan/manta/issues/100)). |
| Analyse                  | You build dashboards of tabs and elements over a run's results, compare a dashboard, tab, or element with another run, and freeze a dashboard. Dashboards and the elements you save are stored with your project, so you see them from any browser. You can save every tab of a frozen dashboard as a PDF. | We plan to add more kinds of chart, such as a Sankey diagram ([#656](https://github.com/manta-plan/manta/issues/656)) and a merit order ([#653](https://github.com/manta-plan/manta/issues/653)), and to let you share single charts with a stakeholder who has no access to the rest of your analysis ([#119](https://github.com/manta-plan/manta/issues/119)). |

## Plans and open questions

The table above covers the web app only.
Three more pages cover the rest of Manta, such as playbook libraries, the data schema, deployment on Kubernetes, and AI.

- [What Manta will become](what-manta-will-become.md): the parts that are designed and not built, with the milestone of each.
- [AI in Manta](ai.md): what the assistant in the web app does today and how we plan to bring AI to every stage of a study.
- [Open questions](open-questions.md): the design questions still to answer and the options for each.
