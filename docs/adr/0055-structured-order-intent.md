# 0055. Judge meaning once and verify evidence independently

## Problem

A person accepted a concrete YOLO proposal with “実行してYOLO”. Coding correctly identified assent, but the worker required the **entire reply** to be an entry in an English/Japanese grammar. It also parsed the assistant's punctuation, examples, task nouns, negations, handoff wording and mode. A valid proposal could block an unrelated new order. Extending those lists cannot solve this for ordinary speech.

## Contract

Coding decides the meaning of the entire turn, including withdrawals, questions, changes, referents, quoted requests and conditional language. It must ask about real ambiguity, not ask the owner to speak a particular way. **No keyword, reply length heuristic, sentence splitter, punctuation convention, regular expression or task vocabulary identifies an offer, order or affirmative reply.** Typed decisions are explicit and fallible. The model may be wrong even when the quoted text is exact. Disable automatic starts for mandatory plan review.

The tool requires a basis and a mode in addition to the target and intent. The previous ambiguous tool payload is not accepted as a direct command. A model should not call the tool to classify ordinary conversation. Only `task_graph` plus `run_now` can reach Home.

- **direct**: quote the current order in evidence. The host preserves the complete owner message. Context can describe only the referenced work. Use the verified local conversation folder or a project ID grounded in the owner turn or an unambiguously referenced recent owner message. A prior assistant message neither authorizes nor blocks a new direct order.
- **accept**: cite the entire current reply, the proposed project ID, and a verbatim passage of the last delivered proposal in context. This is an anchor, not replacement text. The worker reconstructs the goal from the owner reply and the complete visible answer. The server resolves the unique registered project and checks the current owner destination. A stale answer, incomplete quote, substituted proposal, mismatched destination or unavailable delivery proof fails without switching to direct dispatch.
- **mode**: choose default for the existing project preference. For either yolo or review, quote the mode from the current direct order (direct) or from the accepted proposal passage (accept). The explicit YOLO identifier is checked, not inferred. Repeating the same choice does not change the proposal. An incidental mention does not itself request a mode.
- **provenance**: the generation hook retains only opaque delivery identifiers for the last final text answer regardless of wording. For an acceptance, [the existing turn checks](0048-chat-destination.md) still bind it to the person, session, conversation, freshness and final answer. Neither event input nor model reasoning is consent. Live submission, inbox, owner access, current registry, launch preferences, length limits, request identity and duplicate protection remain in force. A bounded pre-Home reason need not quote the owner's text or expose exceptions.

The accepted scope must be safe to share with Planner. Do not silently drop constraints to fit a size limit. This change provides no publication authority, worker permission, approval of a pending operation, automatic recovery or exemption from independent QC.

## Other text surfaces

- Studio Home sends ordinary messages to Planner with the saved automatic-start preference. It never chooses a pending operation by comparing typed text to command words or button labels. An ordinary reply should produce no tasks. Use the actual question's controls to record a decision. See [0029](0029-home-planner.md).
- The legacy verification adapter no longer scans the request, goal, step or acceptance criteria for names, clauses or negations. Use typed resources, operator pins, the review ticket for explicit-only profiles and the actual QC contract. Review standing grants before upgrading. See [0053](0053-project-neutral-verification.md). New Roam project checks remain separate.
- The control plane consumes host stop records, not arbitrary occurrences of words in supervisor advice. The shared stop-record reader and writers preserve the existing ledger format. Do not offer Resume from a partial snapshot missing the host status. Project identifiers, paths, reserved protocol fields, verification receipts, code/command restrictions and private-data screening are not language classifiers. Sensitive material must remain withheld, including any part of the scope needed to approve work. Do not expose a hidden action just to make a message easier to send. Screening can still be conservative.

## Verification

The fixed-decision tests cover multilingual and multiline replies, repeated mode, unrelated preceding text, missing target/intent, quotes, mode evidence and destination conflicts. Chromium drives a real private fixture through an acceptance, duplicate delivery, stale approval and a long preceding investigation. The Lean adapter compares 256 combinations of structural approval conditions. These checks do **not** show that a provider understands a given language. Natural-language examples (including cancellations and non-orders) are in the optional model evaluation, not a simulated host classifier. It is not run by default and must never dispatch work.
