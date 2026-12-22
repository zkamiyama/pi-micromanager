# 0039. Recover a standalone draft and check whether work started

A browser can close between clicking **計画して実行** and receiving the result. On return, the owner needs the original words, the status of that request and a safe way to continue. This decision extends [the single-project Studio contract](0021-standalone-studio.md) and replaces the page-only lifetime in [owner recovery](0038-owner-recovery.md).

## Returning to work

Open the private URL printed by Studio. If Studio also stopped, start it with the same checkout and state directory and use the newly printed URL. No browser profile, tab history or saved password is required. Keep this URL private.

| What happened | What the owner can do |
|---|---|
| I was still typing. | Resume the last saved text, including line breaks and incomplete JSON. Check **下書きを保存しました** before closing. If a save fails, keep a copy of the visible edit. |
| I never selected a workflow. | Return to the unassigned draft even if a workflow now exists. Each workflow has separate inputs. |
| I closed the browser while starting a goal. | Inspect the original request. Reopening sends no start command. A confirmed request shows its workflow and phase. Follow it without resubmitting. |
| I cannot tell whether Studio received the request. | Verify the target. Explicitly retrying the same goal and settings sends the original ID. If it was never received, that action can start paid work. |
| I changed the goal or saved settings. | Review the warning before authorizing a distinct request. To check an earlier request from a different editor, choose **元の依頼に戻る**. |
| Another tab changed my draft or submitted it. | A stale launch stops before dispatch. Copy any unsaved changes and reload to inspect the current version. |
| I lost a local task or Sol planning response. | Reopen the local task with its original ID. Expand the Sol section to check its existing plan. Accepting a plan still requires a separate action. |

## Which state owns each decision

[Studio’s recovery store](../../studio/standalone-recovery.mjs) holds edits in plaintext in `standalone-recovery.sqlite` under the owner's private state directory. The canonical project path separates projects. Keep secrets out of drafts. The store retains one current value per field until it is cleared, replaced or consumed. A cleared field keeps its revision. This is separate from the multi-project retention preference. The in-memory demo and offline HTML preview do not persist drafts.

* [The browser](../../studio/recovery.ts) restores values before enabling the editors. It saves task descriptions, goals, planner choices, workflow imports, settings with their edit base, investigation and QC fields and run-specific messages. A different session cannot inherit another session's input. Restoring text never grants a permission or applies a setting.
* Each page has a fresh writer ID. A newer input can overtake an earlier write from that page. A different writer needs the current revision. When the owner starts a goal, SQLite checks the draft and outstanding request together. Losing the acknowledgement for this transaction prevents dispatch.
* [Quick Start](../../src/automation/quick-launch.ts) owns execution. It reserves the ID with the normalized goal and reviewed profile before work begins. [The host](../../src/host/control-plane.ts) can look up an older request beyond the twelve recent results. A replay returns the original record. Already authorized work can keep running while the browser is closed.
* The browser retires an acknowledged request together with its unchanged input. A different workflow, a newer edit or an unrelated receipt cannot clear that input. Local task creation reuses its workflow ID. Read-only Sol requests bind a separate ID to the original prompt and model. Manual inspection can locate the existing run by ID after a lost response.

## Verification and limits

Run `npm run check`, `npm run test:ux` and `npm run test:studio` with the [pinned tools](0021-standalone-studio.md#compatibility-and-evidence). [StandaloneRestart](../../formal/StandaloneRestart.lean) proves restoration of committed drafts, passive reopening, refusal of stale requests, ID reuse across repeated retries and at most one admission per ID for arbitrary modeled event sequences.

[Conformance tests](../../formal/standalone-restart.mjs) compare 256 four-event histories with the real SQLite launch ledger, reopening it midway. Four revision races check whether a launch is allowed. [Browser tests](../../tests/standalone-restart.mjs) compare nine restored field values and six launch observations with Lean. [Further checks](../../tests/standalone-resume.mjs) discard HTTP replies, close Chromium, restart Studio and open a fresh browser. The tests use disposable Git projects and simulated model responses.

The proof covers admission for a given request ID. It assumes distinct IDs and intact local storage. It cannot recover a keystroke that never reached the host, pre-upgrade page memory or deleted state. Deliberately starting a new request can incur a new charge. Provider billing and remote side effects are outside the model.
