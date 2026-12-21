# Compare recovery behavior on matched tasks

Use this evaluation to check whether a change helps agents complete more tasks and how many requests it consumes. The comparison reads verified snapshots offline. It starts no models, restores no state and prints no prompts, paths or transcripts.

For a credential-free rehearsal, run `npm run build` and `node --test tests/recovery-evaluation.test.mjs`. The tests use real SQLite stores and the snapshot verifier with simulated outcomes.

## Plan the comparison before running either version

Save a private `plan.json` with the exact product commits and one workflow ID per planned pair. Repeated IDs represent independent repetitions. This example covers two pairs, or four trials.

```json
{
  "treatment": "hint",
  "control": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "candidate": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  "workflows": ["wk-check-0", "wk-check-0"]
}
```

Replace the example hashes. Keep an independent record of the plan, launch order and checked-out revisions. The report includes a digest of the parsed plan. The snapshots cannot attest to the source revision or provider authentication.

- Choose `hint` for either identical-error or alternating-cycle guidance or `handoff` for the diagnostic excerpt. Change only the feature under study. Keep the task, seed commit, test suite, model settings, role instructions and limits fixed.
- For `stop`, include an integer `threshold` from 4 through 64. Leave the control limit at zero and set the candidate's `limits.maxRepeatedToolErrors` to the threshold. Both can use the same build.
- Alternate which version runs first. Use fresh state and a clean worktree for every trial. Use one managed implementation task per workflow, a Durable quality profile, sandboxed tests and no publication. Generated diagnosis and synthesis tasks can join the workflow. Record any operator intervention. Preserve approval and hold requirements.

## Collect snapshots

**Live collection can incur charges.** On a compatible owner host, the existing Luna fixture uses the owner's signed-in model and authorizes one synthetic commit in a temporary repository. Install the same fixture in both builds and run the following only with explicit approval for that trial. Use a new target for each run, under an existing owner-only directory.

```sh
node tests/quality-luna.mjs --use-luna --snapshot /private/trials/control-1
```

The fixture fixes the seed commit timestamp, uses workflow `wk-check-0` and writes the snapshot after shutdown, including on test failure if state exists. Keep its digest and exit status. This small task exercises the measurement path. It may finish without triggering either intervention.

For other matched tasks, use [the offline snapshot command](../scripts/offline-state.mjs) after stopping all writers. Select the project host state directory, such as `host-fixture` under the Studio state root. Keep snapshots private. They can contain sensitive local session data. Never commit them or include them in a report.

## Compare the receipts

Create a separate `receipts.json` list. Use the digest returned at capture time. Pair numbers start at one. An absent receipt leaves that trial in the plan as missing.

```json
[
  {"pair":1, "arm":"control", "snapshot":"/private/trials/control-1", "digest":"REPLACE_WITH_TRUSTED_SHA256"},
  {"pair":1, "arm":"candidate", "snapshot":"/private/trials/candidate-1", "digest":"REPLACE_WITH_TRUSTED_SHA256"}
]
```

```sh
node scripts/evaluate-recovery.mjs plan.json receipts.json
```

The command rejects invalid digests, duplicate slots, repeated state roots and unknown pair numbers. It compares the managed base SHA, task specification, model profiles, quality instructions, suite, workflow policy and frozen writer and reviewer limits. Local workspace IDs and derived protocol hashes can differ between versions.

## Read the report

- Report `counts` against `planned` for each version. A verified completion requires a passed task, a sealed implementation and independent QC at the same SHA, successful Durable outcomes, host verification and matching applied transitions. Runtime failures, aborts and tasks that need human repair count as failed. Unfinished or unproved trials remain incomplete.
- `matched` counts comparable pairs. `terminalPairs` requires both outcomes to be verified or failed. Only these pairs contribute to `pairedTotals`, `candidateOnly` and `controlOnly`. Compare missing and incomplete counts first. A selective set of terminal pairs can give misleading results.
- `requests` counts admitted Durable calls across retries and roles. It excludes separate routing and provider-internal retries. `elapsedMs` covers workflow creation through the last workflow or run update, including intervening waits. `interventions` counts manual amendments and additional input reservations. It excludes routine approvals. `abortIntents` is separate because a timeout or host shutdown can request an abort without human input. Unknown counters are null.
- `hintSeen`, `cycleHintSeen`, `idleWarningSeen`, `handoffSeen` and `stopSeen` indicate retained text markers. Activity retention can remove a marker. Prompt text can contain a matching phrase. `possiblePrematureStops` counts candidate stop signals paired with verified control runs. Review these pairs individually. A different trial cannot establish what the stopped run would have done.

The [SWE-bench report](https://github.com/SWE-bench/SWE-bench/blob/main/swebench/harness/reporting.py) and its [denominator issue](https://github.com/SWE-bench/SWE-bench/issues/666) motivate keeping a separate trial plan. [Agent Evaluation Reliability](https://arxiv.org/abs/2610.00651) motivates holding evaluation conditions fixed. [Fail-Fast, Restart-Smart](https://arxiv.org/abs/2608.03222) motivates tracking potentially costly stops alongside successful repairs.

## Compare token use and estimated prices

Snapshots with the Durable usage table can also show what each trial consumed.
Check the counts before comparing amounts. A missing reply or an older snapshot
leaves a gap, even if the workflow succeeded.

- `usage.measured` and `usage.priced` count covered requests within one trial.
  Token totals require all admitted requests, including retries. Input, output,
  cache reads and cache writes stay separate. Unpriced usage can still have tokens.
- `pairedUsage.measuredPairs` counts comparable terminal pairs where both trials
  have complete token data. Both token totals use these same pairs.
- `pairedUsage.pricedPairs` further requires complete pricing on both sides.
  Both USD estimates use this subset. With no qualifying pairs the respective
  totals are null. Incomplete pairs remain visible in the main report.

Prices are the SDK estimates at request time. The report cannot verify an invoice,
provider-internal retries or Studio planning before a workflow exists.
[AI Agents That Matter](https://arxiv.org/abs/2407.01502) motivates comparing
cost alongside success. [Six Pitfalls in Measuring the Cost of Coding Agents](https://arxiv.org/abs/2612.15434)
shows why cache accounting matters when interpreting raw token totals.
