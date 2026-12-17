<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# How a project works in Manta

A project in Manta moves through seven stages, from signing in to sharing the results.
This page explains each stage and the kinds of analysis that Manta is designed to support.
To learn more about the reasons behind Manta's design, see [Manta's purpose](purpose.md).

!!! warning "Manta is still under development"

    Currently, the web app supports some of the stages on this page only in part.
    For more detail on the current functionality of each stage, see the [table of stages](../roadmap/index.md#what-the-web-app-supports-today).
    Our goal is an application that supports all seven stages as this page describes them.

## The stages of a project

The diagram below shows the seven stages and the layers of data that they add to a project.

<div class="manta-figure">
--8<-- "docs/user-guide/project-flow.svg"
</div>

The top row shows what you do, from left to right.
The bottom part shows the [data record](concepts.md), the store in which Manta keeps the project's model, scenarios, and results as layers.
A solid arrow marks a stage where Manta adds a layer.
A dashed arrow marks a stage where Manta reads existing layers.

In the Run stage, you run a [playbook](#playbooks): an analysis made of units of work called [blocks](#blocks).
Manta adds one result layer to the data record for each block.
Manta adds each new layer on top of the layers before it and leaves those layers as they were.
The diagram shows three blocks as an example.

## Projects

A project is one energy system study.
It contains the study's starting model, the scenarios it tests, every run on those scenarios, and the results.
Manta keeps every change to the data of a project.
In the first two stages, you sign in and then create a project or open one you made before.

!!! note "Shared projects"

    Currently, a project belongs to the user who created it, so you work on each project on your own.
    We plan to let a team work on a project together and share it with people outside the team.
    Milestones [M4](https://github.com/manta-plan/manta/milestone/2) and [M5](https://github.com/manta-plan/manta/milestone/3) track this work.

## Models

A model is a description of an energy system.
It contains the network of the system, its technologies and their costs, and its time series, such as demand and weather data.

Every project starts from a model.
You can bring in an existing model of your own system or a ready-made model.
Manta stores the model as the first layer of the project's data record.
In the Model stage, you view the model's network on a map and browse its components and their values.

!!! note "Your own models"

    Currently, when you create a project, you pick a ready-made model that an administrator has added to Manta.
    We plan to let you bring in a model of your own.
    We also plan to add a way to build a model in the web app from ready-to-use datasets in 2027.
    To follow progress on this work, see the [table of stages](../roadmap/index.md#what-the-web-app-supports-today).

!!! note "Supported modelling frameworks"

    Currently, Manta imports only models built with the open-source modelling framework [PyPSA](https://pypsa.org), so every model you can pick in Manta is a PyPSA model.
    The blocks that Manta includes use PyPSA as well.
    Our goal is to support the most widely used open-source frameworks for capacity expansion, production cost, and eventually power flow modelling.
    We plan to represent the models of every framework in a common schema.
    Milestone [M5](https://github.com/manta-plan/manta/milestone/3) tracks this work.

## Scenarios

A scenario is the model plus a set of changes that you want to test.
Examples are a carbon price that doubles by 2035, a new interconnector to a neighbouring country, or faster growth in electric heating.

You define scenarios in the Model stage, starting from an existing scenario and then changing values or adding components.
You can change a value for one component, for every component that matches a type, a carrier, or a location, or for the rows that a table shows after you filter it.
A change sets a value, multiplies it, or adds to it.
A scenario that you define starts as a draft, which Manta keeps in your browser until you save it to the project.
When you save a draft, Manta turns it into a scenario of the project and removes the draft.
A change that multiplies or adds to the time series of many components makes a large save.
Manta asks you to confirm a save that takes minutes and refuses a save that is too large.
Currently, you cannot save a draft that adds a component.
Once you have saved a scenario, you can start a run from it.

Manta stores each scenario not as a full copy of the model but as layers of changes on top of the model layer, called patch layers.
To show you the network of a scenario, Manta reads the model layer together with the patch layers of that scenario.
You can compare scenarios side by side to see which changes each one makes and how those changes affect the results.

## Playbooks

A playbook is a set of blocks chained together into an analysis that you can run.
It gives each of its blocks the settings it needs, so you change only the settings that your study needs.

!!! note "New playbooks"

    Currently, you choose from the playbooks that Manta includes.
    A contributor adds a new playbook [in code](../contributing/playbook.md).
    From 2027 onwards, we plan to add a way to build a playbook from existing blocks in the web app.

!!! note "Order of blocks"

    Currently, Manta runs the blocks of a playbook one after another.
    We plan to support playbooks that run blocks in parallel and in loops.

### Kinds of analysis

Energy system studies fall into a few broad groups.
The table below shows analyses from each group that Manta supports or that we are working to support, with the question each one answers.

| Group              | Analysis                     | Question                                                                                                                       |
| ------------------ | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Capacity planning  | Integrated resource planning | Which mix of generation, storage, and transmission capacity gives a decarbonised system by 2050 at the lowest cost?            |
| Capacity planning  | Network development plan     | Which reinforcements does the transmission network need over the coming decades?                                               |
| Security of supply | Resource adequacy            | Do the planned generation and transmission capacities meet demand in thousands of conditions, such as a cold, windless winter? |
| Security of supply | Capacity requirement setting | How much firm capacity must a system operator procure to keep loss of load within the national reliability standard?           |
| Policy and markets | Policy target setting        | Which carbon budget meets a 2040 emissions target? What does that target cost?                                                 |
| Policy and markets | Bidding zone review          | Would splitting or merging bidding zones lower system costs and grid congestion?                                               |
| Operations         | Day-ahead operations         | Which power plants should a utility run tomorrow and when?                                                                     |
| Robustness         | Sensitivity analysis         | How do the results of any other analysis change under a change such as doubled gas prices?                                     |

### Blocks

A block is one unit of work in an energy model workflow, such as aggregating the time series of a model or optimising technology capacities.
The same few blocks appear in many playbooks.
The diagram shows an example playbook for each of two analyses in the table and the blocks that they share.

```mermaid
flowchart LR
    subgraph irp["Integrated resource planning"]
        direction LR
        i1["Aggregate the<br/>time series"] --> i2["Optimise<br/>capacities"] --> i3["Rolling horizon<br/>dispatch"] --> i4["Calculate<br/>adequacy metrics"]
    end
    subgraph ra["Resource adequacy"]
        direction LR
        r1["Sample weather years<br/>and outages"] --> r2["Rolling horizon<br/>dispatch"] --> r3["Calculate<br/>adequacy metrics"]
    end
    classDef planned stroke-dasharray: 5 5
    class i4,r1,r3 planned
```

A solid box is a block that Manta currently includes; a dashed box is a block that we plan to add.
The example playbook for integrated resource planning first aggregates the time series and optimises capacities.
It then runs a rolling horizon dispatch to verify that supply meets demand with those capacities.
The example playbook for resource adequacy starts from capacities that are already fixed and tests them in many weather years and outage patterns.
Both playbooks use the same blocks for the rolling horizon dispatch and for the adequacy metrics.
Because playbooks can share blocks, a community could build any number of playbooks from one library of blocks that it manages.

### Configuration

Each block has a configuration: the settings of the block, each with its type and its default.
A playbook also has inputs of its own, values that apply to the whole playbook, such as the investment periods to optimise or the number of weather years to sample.
By changing the inputs and the configuration, you can use the same playbook to run a different kind of analysis or the same analysis under different assumptions.

Before a run starts, Manta checks every input and setting and lists every problem that it finds.
You can then fix a mistake in the inputs or the configuration before any block runs.

!!! info "See also"

    For more detail on playbooks, see [Playbooks and blocks](playbooks.md).

## Runs and results

A run is one pass of a playbook over a model scenario, with the inputs and settings you chose.
In the Run stage, you pick a playbook and a scenario, adjust the playbook's inputs and settings, and start the run.
While the run is in progress, you follow its status and its log.

Manta runs each block in turn.
Each block reads the layers it needs, which can include the input model, scenario layers, and the result layers of earlier blocks.
It then adds its own result layer on top.
The result layer of the last block is the final result layer.
Manta keeps the result layer of every block, so you can inspect the intermediate results of a run.
When a final result is unexpected, you can use the intermediate results to find the block that caused it.

In the Inspect stage, you read the final result layer of a run.
This stage has the same layout as the Model stage, with the result data added.
You can see overviews of your system or drill down to specific points of interest, to check that your results look sensible and to prepare for analysis.

In the Analyse stage, you can communicate model insights in dashboards.
A dashboard is a set of tabs, each holding elements: charts, tables, notes, and filters.
Each dashboard shows the results of the run that you choose for it.
You can compare it with a second run, or set a tab or a single element to show a different run.
You can freeze a dashboard to keep its layout and numbers as they are, for example to report on a run.
Once it is frozen, you can print every tab or save them as a PDF from the print dialog.

!!! note "Run, Inspect, and Analyse today"

    Currently, a run starts from the saved scenario that you pick, or from the base case if you pick none.
    To run a draft, save it to the project first.
    For the issues that track this work, see the [table of stages](../roadmap/index.md#what-the-web-app-supports-today).

!!! info "See also"

    To start a run in the current web app, see [Start and follow a run](../howto/start-and-follow-a-run.md).

## Tracing a result

With these stages in mind, you can judge what a study in Manta shows and how to verify that your model and analysis are well formulated.
You can trace each result back to a model, a scenario, a playbook and its settings, and the result of every block in between.
Two parts of Manta's design make this possible:

- Manta keeps the model, each scenario, and the result of every block as separate layers of the data record.
  Every state that the study passed through is still there to read.
- Manta and the modelling tools that its blocks use are all open source.
  Anyone can read how a block computes its result.

Together, they let anyone with access to a project see how the study reached a result, long after the study has ended.

!!! note "Reproducing a study"

    Currently, Manta records the playbook and the settings of each run but not the version of each tool that its blocks used.
    You can trace a result to its playbook and its settings, but you need the tool versions from outside Manta to reproduce the study.
    We plan for each run to record the version of each tool as well, so that anyone with access to the same tools and data can reproduce the study.
    Milestone [M4](https://github.com/manta-plan/manta/milestone/2) tracks this work.
