<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Definitions for the report

Copy both tables into the report's "Legal terms" and "Technical terms" blocks.
Drop a row only if the report does not use the term, and add a row for every new term the report uses.
The legal rows summarise the law as of December 2026: before reusing a case citation or an adequacy decision, check that it still stands.

## Legal terms

The legal definitions follow the GDPR (Regulation (EU) 2016/679), the case law of the Court of Justice of the European Union (CJEU), and the EDPB Guidelines 07/2020 on the concepts of controller and processor, as of the report date.

| Term | Definition |
| --- | --- |
| Personal data | Any information relating to an identified or identifiable natural person (Art. 4(1) GDPR). A dynamic IP address counts as personal data for a website operator that has legal means to identify the person behind it (CJEU, C-582/14, *Breyer*). |
| Processing | Any operation on personal data, such as collection, storage, transmission or deletion (Art. 4(2) GDPR). |
| Controller | The body that, alone or jointly with others, determines the purposes and means of the processing (Art. 4(7) GDPR). The hoster is the organisation that runs a Manta instance and contracts with the providers. It is the controller for the data of the users of its instances. The open-source contributors are not controllers of an instance they do not run. |
| Processor | A body that processes personal data on behalf of the controller and only on its documented instructions (Art. 4(8), Art. 28 GDPR). A processor pursues no purposes of its own with the data. The controller must conclude a contract under Art. 28(3) GDPR with it, usually the provider's data processing agreement. A transfer to a processor needs no separate legal basis, because the processing stays within the controller's own. |
| Independent controller | A recipient that processes the data it receives for its own purposes, such as security, statistics or product improvement, and decides on them itself. No Art. 28 contract applies. The transfer to it needs its own legal basis under Art. 6 GDPR, and the privacy policy must name it as a recipient (Art. 13(1)(e) GDPR). Providers of free public endpoints, such as map tiles or a CDN without a customer contract, often act in this role. |
| Processor versus independent controller | The test is who decides why the data is processed. A provider that uses the data only to deliver the service the hoster ordered is a processor. A provider that also uses it for its own ends is an independent controller for those ends. The contract's label does not decide the role, the actual processing does (EDPB Guidelines 07/2020). |
| Joint controllers | Two or more controllers that jointly determine purposes and means (Art. 26 GDPR). They need an arrangement that sets out their duties. A website operator that embeds third-party content, which makes the visitor's browser send data to that third party, is a joint controller for this collection and transmission (CJEU, C-40/17, *Fashion ID*). This is relevant for every provider that the user's browser contacts directly. |
| Subprocessor | A processor that another processor engages for the controller's data. It needs the controller's prior authorisation (Art. 28(2), (4) GDPR), usually given through the provider's published subprocessor list. |
| Data processing agreement (DPA) | The contract between controller and processor under Art. 28(3) GDPR. It binds the processor to the controller's instructions, confidentiality, security measures, support with data subject rights, and deletion or return of the data. |
| Processing register | The record of processing activities that each controller and processor keeps (Art. 30 GDPR). It lists the purposes, data categories, recipients, third-country transfers and deletion periods. |
| Legal basis | Processing is lawful only on one of the grounds in Art. 6(1) GDPR. This report mentions two of them: consent and legitimate interest. |
| Consent | A freely given, specific, informed and unambiguous indication of the data subject's wishes (Art. 4(11), Art. 6(1)(a) GDPR). In Germany, storing information on the user's device or reading it from there also needs consent under § 25 TDDDG, unless it is strictly necessary for a service the user requested. |
| Legitimate interest | Processing that is necessary for a legitimate interest of the controller or a third party, unless the data subject's interests override it (Art. 6(1)(f) GDPR). It needs a documented balancing test. The Munich Regional Court rejected this basis for Google Fonts because self-hosting was possible (LG München I, 3 O 17493/20). |
| Third country | A country outside the European Economic Area (EEA). A transfer of personal data to a third country is lawful only under Chapter V GDPR (Art. 44 ff.). |
| Adequacy decision | A decision of the European Commission that a third country ensures an adequate level of protection (Art. 45 GDPR). Transfers to that country then need no further safeguards. |
| EU-US Data Privacy Framework (DPF) | The adequacy decision of 10 July 2023 for US companies that certify under the framework. Google, Microsoft (GitHub) and Anthropic must each be checked against the DPF list. The General Court upheld the decision in September 2025 (T-553/23, *Latombe*), and an appeal to the CJEU is possible. |
| Standard contractual clauses (SCC) | Contract clauses adopted by the European Commission (Implementing Decision (EU) 2021/914) that allow transfers to a third country without an adequacy decision (Art. 46(2)(c) GDPR). They need a transfer impact assessment. Most US providers include them in their DPA as a fallback to the DPF. |
| Data protection contact | The person or data protection officer (Art. 37 to 39 GDPR) who advises on and checks the processing within the hoster. |

## Technical terms

| Term | Definition |
| --- | --- |
| Instance | One running copy of Manta, with its own database, users and web address. |
| Virtual machine (VM) | A computer rented from a cloud provider, here Google Cloud, on which an instance runs. |
| Zone | The Google Cloud location of a VM, which sets the country where its data is stored, such as `us-central1-a` (Iowa, USA) or `europe-north2-a` (Stockholm, Sweden). |
| Container | An isolated process with its own software, used to run each part of Manta on the VM. Its output goes to the VM's journal (log). |
| Branch, `main`, `app` | Lines of development in the code repository. `main` holds the merged code, `app` the released code of the instance for real users, and a feature branch work that is not merged yet. |
| Commit | One saved version of the code, named by a hash such as `d5d623d`. |
| GitHub Actions, workflow, runner | GitHub's automation service. A workflow is an automated job, such as a deployment, and a runner is the GitHub-hosted machine that executes it. |
| Container registry (GHCR) | GitHub's storage for the built software images that the VMs download. |
| API, endpoint | An interface through which one program requests data from another over the internet. An endpoint is one address of such an interface. |
| CDN (content delivery network) | A network of servers that delivers files, such as program code, to browsers from a location close to the user. |
| IP address (IP) | The network address of the user's device or network, sent with every request the browser makes. |
| User agent (UA) | A text that the browser sends with every request, naming the browser, its version and the operating system. |
| Basemap, map tile | The background map of a map view. The browser loads it as small square images or data pieces (tiles) for the area on screen, so the tile requests reveal which area the user views. |
| Attribution | The copyright notice that a map provider's terms require on the map, such as "© CARTO". |
| DuckDB-Wasm, extension | A database engine that runs inside the browser. An extension is an add-on module that it downloads when needed. |
| Webhook | An address that receives automated messages, here the deployment results that GitHub posts to a Discord channel. |
| Ops Agent, Cloud Logging, Cloud Monitoring | Google's software on the VM and the Google services that receive its logs and usage figures. |
| Retention | How long a service keeps data before it deletes it. |
| Keycloak | The open-source login service inside each instance. It stores the user accounts and passwords. |
| User sync | The Manta workflow that reads user accounts from a Google Sheet and creates or updates them in Keycloak. |
| Plain-text password | A password stored in readable form, not as a protected hash. |
| Google Workspace account, consumer account | A paid Google business account, which comes with a DPA, and a free personal Google account, which does not. |
| AI chat, language model | The chat in Manta that answers user questions. A language model is the AI system that writes the answers, run by the provider (Anthropic or Google). |
| Embeddings | Number lists that a model computes from text, used to find the documentation passages that match a question. |
| Unpaid tier (Gemini API) | Google's free access level to the Gemini API. Google uses the submitted content to improve its products, human reviewers may read it, and apps that serve users in the EEA, Switzerland or the UK may use only the paid tier. |
| ADR | Architecture decision record: a document in the repository that records a technical decision and its reasons. |
