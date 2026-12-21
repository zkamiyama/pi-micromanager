# 0026. Continue role history across Durable retries

See [ADR 0027](0027-recall-and-cache.md) for the current automatic history, lookup and context-edit policies.
Accepted. Updates the context policy in ADR 0006 and ADR 0022.

## Scope

Ordinary Durable implementation and QC attempts retain separate histories by default. Each attempt still owns a unique Pi session, budget, tool permissions, approvals and evidence. Native PI WEB, missing-report reinspections, diagnosis and final integration are outside this policy.

Walk back through at most four consecutive completed, sealed attempts with matching task, role, project, workflow, workspace, provider, model, effort, policy and check configuration. Stop at an incompatible or unverifiable attempt. Older launches without scope metadata start a new history. Two consecutive failed QC reports with matching failed criterion IDs, or matching normalized summaries when IDs are unavailable, reset both roles. Writers still receive the explicit repair request.

## Request construction

Read public user and assistant text from Pi storage or the open conversation. Include the role's own report and failed checks. Exclude tool calls, tool results, private reasoning and system messages. Never replay a previous turn. Append no duplicate transcript to the launch ledger. History is untrusted and grants no permissions. QC must inspect the current revision and submit a new report.

Keep the task description and criteria ahead of historical material and attempt-specific evidence. Limit history to 16,000 bytes and shrink it as the live request grows. Prefer recent summaries when details no longer fit. The size estimate uses serialized bytes as a conservative proxy for tokens. If the budget runs out, omit history.

Diagnostics aggregate provider-reported cache reads and writes by workflow, role and model. Compare measured requests and total usage on equivalent workloads. Provider cache hits and lower costs are not guaranteed.
