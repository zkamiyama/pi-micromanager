# 0033. Keep reviewed project notes across Pi Home model changes

A native Home session follows a specific model and effort. Owners also need durable project conventions and lessons that survive that choice. Studio now uses MemoryJS 6.2.0 for SQLite persistence and time decay. The host controls who can save notes, when they apply and which model can see them.

## Write and recall

The owner creates a note or edits a suggestion from the most recent 24 sealed evidence entries in the selected project. Up to four failed QC reviews appear for consideration. Saving a suggestion rechecks the workflow, run and commit against the host ledger. The note is owner-authored and carries a source reference. It cannot change the original verdict. Unavailable evidence yields no candidates and leaves manual edits available.

Each private database name includes a digest of the project ID and canonical root. The owner API checks the revision of the entire note set under a per-database SQLite writer lock. A fresh MemoryJS handle observes changes from other processes. Editing replaces the observation under the same key. Normalized exact duplicates are rejected. Deleting a note removes it from future retrieval. The original QC evidence remains searchable and may appear again as a suggestion.

For new requests to a selected project's Pi Home, Studio matches words in the current request with local Japanese word segmentation and case normalization. The score multiplies distinct overlapping word count by importance, initially 8 with a 30-day half-life from the last edit. At 1 or below the note becomes inactive. Retrieval never reinforces it. Pinned notes come first and bypass decay. No embedding service, background model call or vector server is required.

The provider receives an untrusted context block only on that turn. Pi Durable stores the original user message without this block. All-project requests, a separate Planner, the Antigravity CLI, workers, QC, supervisor advice and diagnostics receive no direct retrieval. Replies and handoff text can still convey information from notes. Saved notes cannot grant approval. If the notes change while planning, Studio rejects the in-flight result before launch.

## Why the owner resolves conflicts

Run `npm run test:memory` with a clean install to reproduce the synthetic probes. On Linux with Node 22.19.0 and 24.24.0, four processes wrote 250 distinct keys each. All 1,000 rows survived reopening and the SQLite integrity check passed. A separate fixture verified same-key replacement, a synthetic vector round trip and a configured 24-hour half-life. These checks do not measure semantic retrieval.

The default conflict detector caught none of three Japanese pairs and one of three English pairs. The importance scorer ranked a lunch anecdote above a production database restriction. Session consolidation promoted all three example notes. Calling the duplicate merger then put permission and prohibition in one record. Studio leaves those decisions to the owner. Default FTS missed the word 認証 in 認証方式, so retrieval uses segmented word overlap. Paraphrases without shared terms may be missed.

Run `npm run check` for persistence, stale revisions, source validation, provider input and project isolation. `npm run test:studio` exercises the editor in Chromium. Both use simulated provider replies for these memory tests.
