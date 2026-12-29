# 0050. Opt a local-owner project into executing project code on Windows

**Superseded by [ADR 0053](0053-project-neutral-verification.md).** For the retired configuration, procedures, evidence requirements and verification limits see `git show 574623b:docs/adr/0050-local-windows-trust.md`. Those instructions describe the earlier implementation only.

## Authority and risk

Unlike the [request-only broker](0049-windows-build.md), this design let a local owner trust code from a particular project and repository without reviewing each job. It did not grant a shell to a model. It did let committed code and dependencies run with the Windows account’s privileges. Neither a pinned commit nor the Linux sandbox protects the account from that code. The decision was separate from YOLO, Git permissions, publication and independent QC.

## Fences and limits

The host bound a request to a clean managed checkout, task, generation and producer. It checked authorization and deadlines, serialized local work before reservation and retained claims and evidence for investigation. Waiting was not a reservation. A request, a refusal or an incomplete run could not establish a successful measurement. Required checks depended on matching evidence at the writer handoff and again at independent review of the frozen commit.

These checks did not establish resource availability, process containment, hardware behavior or the validity of a project’s measurements. Withdrawing trust could block further admission but could not guarantee termination of an active process.

## Retirement

Built-in procedures coupled the host to one project's changing verification rules. The owner must now [install the procedure and configure its trust separately](../VERIFYING.md). The old settings do not grant access to a new worker. Preserve old graphs, questions, jobs and receipts without relabeling or replay. Reconcile uncertain execution before authorizing new work.
