# 0031. Ask the owner before spending a failed attempt

## Decision

Studio workers check local evidence at the start of work and when a new blocker appears. The implementer or QC reviewer can call `mm_request_input` for missing facts, ambiguous or conflicting requirements and external access. Reversible choices and technical defects stay in the implementation and review loop. This tool is available to automatic Pi Durable implementation and QC runs in a reporting Studio host. It excludes final integration, diagnostic reviews, reinspection and the agy adapter.

The runtime requires a successful repository inspection, a criterion number, a bounded question, the impact and an alternative. It records the observed tool and location. A request freezes further tools. Only a proved idle turn can release capacity. The scheduler leaves the DAG step active and its dependents blocked. Other branches can proceed within the existing role and host limits.

Access questions go directly to Home. With recovery configured, the Supervisor may suggest one further local investigation on the first question. It has no execution tools. Outside [managed local fact review](#managed-local-fact-review), a second question in that run goes to Home. There are at most three accepted requests per run. Authentication lookup retries only recognized transient failures twice. Git decisions stay on their existing permission path.

## Answer and recovery

Home shows the impact, local evidence and alternative. Count each blocked descendant once. During a comparison the original task holds the downstream edges until all candidates settle. An unanswered alternative blocks those consumers too. Completed investigations no longer contribute to the count. [Blocked.lean](../../formal/Blocked.lean) checks these counts against the Core projection. The owner can review an earlier reply to an identical question in this workflow. Sharing across projects requires review of the destinations. Each delivery independently checks the current report, revision, generation and run. Partial delivery is possible.

The runtime records the answer before scheduling. On admission it checks the current task, worktree, ancestors, QC snapshot when applicable, policy and capacity. A transaction consumes the answer once, charges an input and restores elapsed waiting time. Pi continues in its existing session. An unproved submission needs reconciliation. Only owner answers from completed and sealed runs can inform later implementation and QC of the same task. Up to three recent answers travel as data. Permissions, acceptance criteria, attempts and request counters remain unchanged.

On restart, an idle turn can enter the waiting state only after the runtime verifies all submitted inputs. If all execution slots are busy, the answered question stays queued. A pending answer consumes no additional attempt.

Home confirms a repeated answer only when its text matches the accepted answer after trimming whitespace. A different answer for the same question is rejected. The reporting ledger stores the run ID, question ID and answer digest so it can recover an interrupted receipt from the runtime, even after the worker has consumed the answer. A receipt from an older installation without this binding cannot confirm a resubmission.

### Unissued owner project checks across a pause

An explicit schedule restart changes the control generation. An answered, parked owner-project writer that has not reserved a check can continue its original input session. The host revalidates the exact role, launch, policy, dependencies, checkout, task, live question, idle harness and capacity. It checks for any writer reservation before opening and again before consuming the answer. Keep the initial safety fingerprint, original generation receipt, tool counts and budget. Add a session-bound admission receipt for the new generation only after consuming the scoped answer. Fenced tools and settlement must agree on this admission. Reopening storage alone cannot create it. Do not transfer a reservation, evidence read, measurement, QC session or installed-worker authorization. A lost submission acknowledgement is not permission to submit again.

## Private owner answers are not public evidence

A direct owner clarification and a Coding reply sent at the owner's direction are private input to the addressed worker. Do **not** apply the public evidence classifier, search for credential-related words, classify opaque sequences, parse paths or special-case recognized websites. Public source URLs, full revisions, package identifiers and technical terms often look like secrets. Enforce the existing nonempty text and 700 UTF-16 code unit bound before trimming. Reject the reserved redaction placeholder and text that cannot round-trip through storage (NUL or invalid UTF-16). Never truncate or rewrite an answer to fit.

Roam, Studio, receipt reconciliation and the run ledger validate the same envelope. The private run and same-workflow answer history retain the trimmed original. The reporting ledger uses a digest. Do not enter credentials: the worker, model provider and subsequent same-task decisions can receive these words. This is not a grant of additional access. Keep public evidence redaction and the independent restrictions on worker questions, automatic recommendations, live run instructions and Planner discussions. An older backend may still return a content rejection; it is not authorization to resend.

## Verification limits

Lean checks admission, retry and local investigation predicates. The reply model checks the structural envelope. Concrete tests cover long references, unchanged technical wording, public redaction, rejection of malformed input, durable consumption and recovery. Tests cover storage, scope, restart and scheduling. These checks cannot prove that a search was exhaustive or that an agent correctly identified the missing fact. The public text filter is a precaution. Keep secrets out of questions and answers.

## First technical reply (local evidence, not owner delegation)

An implementer who has inspected the repository may ask for a fact that the task already supplies. During the first missing-fact review, the Supervisor may choose a whole public fact with `{"action":"cite","source":"criterion"}` or `{"action":"cite","source":"qc"}` instead of suggesting another local search. The host, not the advisor, supplies the exact current acceptance criterion or its failed check from the immediately preceding attempt of the same task. Require the sealed, applied QC identity including verdict, session, revision and SHA. No other task, private diagnostics, free-form model answer, partial quote, withheld text, passing result or unverified check can be cited. A missing or rejected citation leaves the question for the owner. The normal scheduling, review and capacity checks still apply. No extra consultation or budget is added.

The ledger records the source and permits one consumption. This reply is not an owner decision, a permission change, a QC verdict or an owner fact for later attempts. Access, ambiguous goals, conflicts, repeated questions and operator decisions still go to the owner. A resumed idle conversation refreshes the registered tool declarations before consuming its answer; it cannot replay a tool. A completed answer cannot replace a later request. The Lean model checks eligibility, not relevance or correct classification.

### Screen before notifying Home

Parking a first missing-fact request is not an owner escalation. The outbox and live owner view defer it during the first 30 seconds for scheduler admission, then only while its single durable screening claim has a live reviewer (125 seconds at most from parking, including a bounded model turn). A successful search suggestion or grounded reply stays private to the worker and is consumed once. A pause, invalid response, lost reviewer on restart or exhausted window exposes the unresolved input on refresh without repeating the consultation. Recheck the active session, generation, task, review window and owner intent before delivering advice. The scheduler refreshes after ticks and the control plane also refreshes after review. The answer ledger, approval path, real access and repeated or conflicting questions remain independent. Lean checks the projection predicate, not delivery, time or model accuracy.

### Managed local fact review

A missing build fact is not automatically an owner decision. Extend first-question review only in a reporting local-owner host with **persisted** managed YOLO, Durable sandbox, independent quality, recovery and no publication. Stamp the current generation and revision on a new, inspected missing-fact question from the active ordinary implementation or QC session. Never take these fields from the tool. Recheck the workflow, role, attempt, workspace, run, session, question, owner intent, pending decisions, holds and live claim through delivery. Do not enroll old inputs. In the same run allow distinct follow-ups, not a repeat of a consumed question (exact trimmed text). The three-request cap and a fresh inspection after resuming still apply.

The Supervisor can point to a new local search or a prior reply already in the worker's context. Only public question topics for the same task and criterion can enter that index, not answer text. Historical inputs must be consumed owner replies in completed, sealed runs. A criterion or failed-check citation is still writer-only. Both roles can receive a **host observation**, not a proposed answer written by an advisor:

- `host-tools`: fixed executable names visible on the service build search path. Do not execute them.
- `windows-tools` and `windows-build`: on WSL, compare fixed Windows application lookups to canonical WSL files. Check the round trip, stable identity, bounded file size and matching SHA-256. Report only names, numeric versions when available, aliases and digests, or non-resolution. Do not launch the applications.
- `windows-temp`: the current Windows account's standard local Temp only. Check ownership, fixed drive, non-reparse ancestry, mapping and WSL access. Report drive, length, spaces and free GiB; do not write a test file.
- `windows-prefixes`: report names and local directory counts for predefined Windows build environment hints, not their values. These checks do not establish package provenance, installation permission, write success, a toolchain selection or a measurement.

The reviewer can select only an exact source ID. No model path, shell command, environment key or free-form exception is relayed. The host projects the data and binds it to the open screened question with a single-use handle. Worker history keeps the observation separate from owner replies. Recheck observations before use. These probes assume a trusted local system installation; they do not authenticate the software on the machine.

A technical referral or unavailable observation allows **one** sequential independent Architect consultation in the existing scheduler slot, subject to the configured role limit, normal provider and model budgets and separate non-replayable reservations. The Architect may not repeat the unavailable probe or refer again. Both share the existing live review window. Never turn an explicit pause into a second vote. Invalid or stale responses, interrupted reviews, unavailable capacity, exhausted bounds and unresolvable issues leave the input with the owner. No new authority, retries, scheduling start, test, checkout or verdict is granted. The previous first-question behavior remains for other modes. Lean checks the additional eligibility predicate; integration tests use real parked sessions with scripted models, not a proof of semantic relevance.

### Owner-mediated chat replies

A separate [Coding intervention](0055-structured-order-intent.md#existing-graph-interventions) is an explicit decision on an active owner turn, not another Supervisor attempt. It uses the live Home post and the same serialized answer ledger as the card. A delegated missing-fact citation on this path carries the whole visible current criterion and a fixed label, never a model-written technical answer or a new permission. The automatic Supervisor review above remains independent. Neither a notification nor an owner answer changes the host's actual access.

### Access stays with the owner

[ADR 0053](0053-project-neutral-verification.md) retires the special tool replies, installation notices and automatic denial explanations recorded in `git show 574623b:docs/adr/0031-clarification.md`. Installing a verifier, naming a check or receiving a refusal cannot answer an access question. Do not enroll old questions retroactively, rewrite their receipts or infer consent from an earlier technical reply.
