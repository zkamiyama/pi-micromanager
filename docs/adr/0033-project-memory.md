# 0033. Keep reviewed project notes across Pi Home model changes

A native Home session follows a specific model and effort. Owners also need durable project conventions and lessons that survive that choice. Studio now uses MemoryJS 6.2.0 for SQLite persistence and time decay. The host controls who can save notes, when they apply and which model can see them.

## Write and recall

The owner creates a note or edits a suggestion from the most recent 24 sealed evidence entries in the selected project. Up to four failed QC reviews appear for consideration. Saving a suggestion rechecks the workflow, run and commit against the host ledger. The note is owner-authored and carries a source reference. It cannot change the original verdict. Unavailable evidence yields no candidates and leaves manual edits available.

Each private database name includes a digest of the project ID and canonical root. The owner API checks the revision of the entire note set under a per-database SQLite writer lock. A fresh MemoryJS handle observes changes from other processes. Editing replaces the observation under the same key. Normalized exact duplicates are rejected. Deleting a note removes it from future retrieval. The original QC evidence remains searchable and may appear again as a suggestion.

For new requests to a selected project's Pi Home, Studio segments Japanese words and normalizes case. Unpinned notes start at importance 8 with a 30-day half-life from the last edit. At 1 or below the note becomes inactive. Retrieval never reinforces it. Up to four pinned notes come first and bypass decay. Studio sends at most six notes in all.

The provider receives an untrusted context block only on that turn. Pi Durable stores the original user message without this block. All-project requests, a separate Planner, the Antigravity CLI, workers, QC, supervisor advice and diagnostics receive no direct retrieval. Replies and handoff text can still convey information from notes. Saved notes cannot grant approval. Use the current Home text for a multiline preview. For the same project and text, the next send checks the reviewed note selection, even if no notes matched. If the notes change while planning, Studio rejects the in-flight result before launch.

Evidence search keeps the query local. The owner can preview up to six public excerpts with up to two checks and three failures apiece. Matching fields take priority. A changed excerpt requires review before sending. Overlong search terms remain editable and must be shortened before searching.

## Local search by meaning

Word matching is always available. On Linux with Python 3.12 or newer, pip and `libseccomp.so.2`, run `npm run memory:setup` and restart Studio to add semantic search. Setup fetches the [pinned ONNX conversion](https://huggingface.co/onnx-community/embeddinggemma-2-ONNX/tree/daa72c51243991dfcaf9f9137d2c573d8f7790c0) of [EmbeddingGemma 2](https://huggingface.co/google/embeddinggemma-2). It verifies SHA-256 digests for the tokenizer, Q4 text graph and weights, installs Python wheels into a private directory and runs a local test before publishing the directory at `~/.local/share/pi-micromanager/embeddinggemma-2-q4-v1`. The repository contains no model weights.

The first eligible request starts a CPU worker with isolated Python, private pipes and a seccomp filter that blocks network connections before the runtime loads. The worker processes text only, truncates at 512 tokens including the retrieval prefix, and normalizes the first 256 dimensions. It exits after two idle minutes. No service, API key or GPU is needed for embedding. Setting `"semanticMemory": false` in the workspace configuration disables the worker. The configured Home provider still receives the selected notes on normal requests. The preview in **Memory** runs the same selection locally without calling Home.

Studio stores note vectors in MemoryJS SQLite and checks the model version, content digest, dimension and norm before reuse. Query vectors are discarded. Editing text invalidates its vector. Forgetting a note removes its vector. Inference runs outside the writer lock. Studio checks the note revision again before caching or using results. When an index takes too long, Studio saves completed batches and resumes at the next search. Missing dependencies, a worker fault or an incomplete index leave pin and word matching available.

At most two active unpinned notes receive a semantic score. Their cosine similarity must reach 0.76 and be within 0.02 of the best active unpinned match. Each unpinned note scores its decayed importance times the sum of distinct overlapping words and twice its eligible similarity. All other similarities count as zero. More recent edits break ties.

After setup, run `npm run test:memory:local` to exercise the CPU model, SQLite, and Home with a simulated provider. In the Japanese calibration set, correct notes ranked first for 24 of 24 direct questions and 13 of 24 paraphrases. They appeared in the selected notes for 14 of 24 paraphrases. Four unrelated questions returned no notes. These examples informed the threshold. They cannot predict accuracy on another project. For example, a request about modifying data in a commercial system retrieved a note prohibiting direct edits to the production database, even without a shared word.

## Why the owner resolves conflicts

Run `npm run test:memory` with a clean install to reproduce the synthetic probes. On Linux with Node 22.19.0 and 24.24.0, four processes wrote 250 distinct keys each. All 1,000 rows survived reopening and the SQLite integrity check passed. A separate fixture verified same-key replacement, a synthetic vector round trip and a configured 24-hour half-life. These checks do not measure semantic retrieval.

The default conflict detector caught none of three Japanese pairs and one of three English pairs. The importance scorer ranked a lunch anecdote above a production database restriction. Session consolidation promoted all three example notes. Calling the duplicate merger then put permission and prohibition in one record. Studio leaves those decisions to the owner. Default FTS missed the word 認証 in 認証方式, so the lexical search uses segmented word overlap. Semantic similarity alone cannot resolve conflicting rules.

Run `npm run check` for persistence, stale revisions, source validation, provider input and project isolation. `npm run test:studio` exercises the editor and local preview in Chromium. Both use simulated provider replies for these memory tests.
