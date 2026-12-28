# 0031. Ask the owner before spending a failed attempt

## Decision

Studio workers check local evidence at the start of work and when a new blocker appears. The implementer or QC reviewer can call `mm_request_input` for missing facts, ambiguous or conflicting requirements and external access. Reversible choices and technical defects stay in the implementation and review loop. This tool is available to automatic Pi Durable implementation and QC runs in a reporting Studio host. It excludes final integration, diagnostic reviews, reinspection and the agy adapter.

The runtime requires a successful repository inspection, a criterion number, a bounded question, the impact and an alternative. It records the observed tool and location. A request freezes further tools. Only a proved idle turn can release capacity. The scheduler leaves the DAG step active and its dependents blocked. Other branches can proceed within the existing role and host limits.

Access questions go directly to Home. With recovery configured, the Supervisor may suggest one further local investigation on the first question. It has no execution tools. A second question in that run goes to Home. There are at most three accepted requests per run. Authentication lookup retries only recognized transient failures twice. Git decisions stay on their existing permission path.

## Answer and recovery

Home shows the impact, local evidence and alternative. Count each blocked descendant once. During a comparison the original task holds the downstream edges until all candidates settle. An unanswered alternative blocks those consumers too. Completed investigations no longer contribute to the count. [Blocked.lean](../../formal/Blocked.lean) checks these counts against the Core projection. The owner can review an earlier reply to an identical question in this workflow. Sharing across projects requires review of the destinations. Each delivery independently checks the current report, revision, generation and run. Partial delivery is possible.

The runtime records the answer before scheduling. On admission it checks the current task, worktree, ancestors, QC snapshot when applicable, policy and capacity. A transaction consumes the answer once, charges an input and restores elapsed waiting time. Pi continues in its existing session. An unproved submission needs reconciliation. Only owner answers from completed and sealed runs can inform later implementation and QC of the same task. Up to three recent answers travel as data. Permissions, acceptance criteria, attempts and request counters remain unchanged.

On restart, an idle turn can enter the waiting state only after the runtime verifies all submitted inputs. If all execution slots are busy, the answered question stays queued. A pending answer consumes no additional attempt.

Home confirms a repeated answer only when its text matches the accepted answer after trimming whitespace. A different answer for the same question is rejected. The reporting ledger stores the run ID, question ID and answer digest so it can recover an interrupted receipt from the runtime, even after the worker has consumed the answer. A receipt from an older installation without this binding cannot confirm a resubmission.

## File references in owner replies

A relative path can look like a single opaque value because `/` is also part of the base64 alphabet. For **owner clarification answers only**, screen the components of a delimited, slash-separated relative filename with an extension individually. Retain every component and the surrounding prose in the sensitivity check. Do not open files or interpret references as permissions. A long opaque component, a sensitive marker or an unrelated opaque string still blocks the entire reply. URLs, absolute paths and arbitrary slash-separated data do not get this exception. Generic public evidence, worker questions and Planner discussions retain the stricter filter.

Roam checks before dispatch and returns only a reason code on refusal. Studio, report reconciliation and the run ledger use the same validation and trimmed original answer, not the screening representation. Only the private same-workflow, same-question review can offer the previous text; the report receipt still uses its digest. This changes neither the 700-character bound nor the conditions for resuming a run. See [the reply editor](0046-roam-interruptions.md).

## Verification limits

Lean checks admission, retry and local investigation predicates. The reply model also checks the precedence of size and sensitive markers over the file exception; it takes lexical classification as input. Concrete tests cover file references, rejection, durable consumption and recovery. Tests cover storage, scope, restart and scheduling. These checks cannot prove that a search was exhaustive or that an agent correctly identified the missing fact. The public text filter is a precaution. Keep secrets out of questions and answers.

## First technical reply (local evidence, not owner delegation)

The previous routing could ask a person to supply an already stated requirement or collect a log even when the current writer had the tool. Two bounded routes handle **new** missing-fact questions from implementers after a repository inspection. Neither route gives a chat agent the owner's identity or an answer RPC.

1. In an eligible Stage C task ([0050](0050-local-windows-trust.md)), a request for the named CPU contract's Windows evidence before trying the available build tool can receive the actual tool names and their constraints in the tool result. A host receipt records the question ID, criterion and response. This is one capability explanation, not a build, a waiting request, a new model call, or evidence of completion. No command or path is supplied by the question. The worker must repair local QC failures, satisfy the reproduction gate and commit before using the broker. A repeated request cannot obtain a second technical reply.
2. During the existing first-question Supervisor review, the advisor may choose a whole public fact with `{"action":"cite","source":"criterion"}` or `{"action":"cite","source":"qc"}` instead of suggesting another local search. The host, not the advisor, supplies the exact current acceptance criterion or its failed check from the immediately preceding attempt of the same task. Require the sealed, applied QC identity including verdict, session, revision and SHA. No other task, private diagnostics, free-form model answer, partial quote, withheld text, passing result or unverified check can be cited. A missing or rejected citation leaves the question for the owner. The normal scheduling, review and capacity fences still apply. No extra consultation or budget is added.

The second route uses a distinctly sourced answer in the existing single-consumption ledger. Neither route is an owner decision, a permission change, a QC verdict, or an owner fact for later attempts. Legacy questions are not enrolled retroactively. Real access, ambiguous goals, conflicts, repeated questions and operator decisions still use the original owner path. A resumed idle conversation refreshes the registered tool declarations before consuming its answer; it cannot replay a tool. A completed answer cannot replace a later request. The Lean model checks the eligibility conjunction; relevance of a selected fact and correct classification of questions are not proved.
