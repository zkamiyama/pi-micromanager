# 0027. Recall verified history on demand and delay large context edits

Updates ADR 0026 for ordinary Durable implementation and QC. Run identity, admission, approval, model choice, recovery and evidence rules are unchanged.

[ADR 0028](0028-native-continuation.md) replaces projected retry context and read pruning with Pi continuity for new Durable jobs.

## What an agent sees

Keep the goal and criteria ahead of historical material. Include a bounded excerpt from the last compatible attempt and its report, with verified commit and check metadata when available. Rework should address every unresolved subcase together. Existing bounded QC feedback still crosses from reviewer to writer. Never inherit a previous read receipt, approval or verdict as proof for this attempt.

Use `mm_history` for older evidence. With no arguments it lists up to six records. Supply a literal phrase in `query` for SQLite FTS5 search, or an `id` from the results to read up to 3,000 characters. The optional `offset` counts results when browsing or searching and characters when reading. Each call consumes the ordinary host tool budget. Requests after retrieval still cost model tokens.

The tool is available when the host finds compatible prior history or a verified direct dependency. It builds an in-memory index of authorized excerpts. The first lookup loads public dialogue from consecutive sealed attempts of the same role, task, workflow, workspace and model under the same policy. Stop on gaps, changed permissions or an explicit history reset. Each source uses at most 64 recent entries and 10,000 characters. Exclude hidden reasoning and tool payloads. Direct dependencies contribute only public QC summaries for the exact passing revision pinned at launch. They never grant access to another agent's transcript. No cross-project or competing-branch search.

## Context edits

Within a Run, retain the two most recent successful file or history reads. Mark earlier results larger than 1,024 serialized bytes as candidates. Estimate repeated cache-read cost and the cost of recomputing the affected suffix using catalog prices and serialized byte lengths. Replace candidates with a short notice when accumulated rent reaches rebuild cost or the request hits the conservative pressure threshold. Without usable prices only the pressure rule applies. This is a heuristic inspired by [LazySweep](https://arxiv.org/abs/2612.28038). It does not predict provider cache hits. The projection lives in memory and can reset on restart. Original Pi entries stay intact.

## Verification

Run npm run test:lean for abstract authorization and sweep rules and their TypeScript truth tables. The proof does not cover SQL isolation, provider caching, tokenization or model decisions. Tests exercise sealed history after restart, tool execution, stale dependencies, role restrictions, pagination and cache pricing. Evaluate whole tasks, including failed attempts. Calculate the cached input share as cache reads divided by the sum of uncached input, cache reads and cache writes. Keep provider-reported estimates separate from invoices.
