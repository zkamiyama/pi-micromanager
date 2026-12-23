# 0047. Guide the owner from the first goal to verified results

## What the first visit exposed

We opened a new Coding conversation in Japanese and asked for a tab-separated invoice reader that accepts empty input. We reviewed the plan, approved the first local commit, opened the running step and asked for an investigation of empty input. The first implementation split an empty string into a single empty field. The reviewer rejected it. We switched to a phone viewport to decide what to do next.

On that screen the investigation still said it was running even though the findings were ready. The reason for failure was inside a collapsed history item. After **Approve rework**, the step read **Ready**, yet no new approval appeared. The workflow had stopped scheduling work. **Resume** was outside the full-screen inspector.

[ADR 0046](0046-roam-interruptions.md) protected the authority to make each decision. The missing requirement was for the owner to be able to tell which decision is pending, what the previous action changed and how to get to the next step.

## Observable expectations

Each row describes a state transition and the evidence the owner should be able to see. Test names are relative to `roam/test` unless otherwise specified.

| Action | Expected result | Regression coverage |
| --- | --- | --- |
| Open a goal on a slow connection | The editor stays usable while it reads the project settings. Until the mode is known the button cannot start a plan and the screen makes no promise about manual review. A failed read offers Reload. | goal |
| Choose how to run on a narrow phone | Both the manual review and automatic update labels fit at 320 CSS pixels. The full choice remains readable before submission. | journey.browser |
| Select a project, submit or review | Identify projects that auto-approve local commits and integration. QC still applies. No project gets publishing permission. Discard stale settings and note previews when the routing changes. | goal, journey.browser |
| Reload or check an uncertain launch | Read the existing request. Say that the app is checking it until a confirmed phase arrives. Announce the outcome of each batch together. Never resend. A missing original draft cannot be offered as a restored goal. | reload, goal |
| Read a Git approval | Show the goal, step, scope and all checks in the current language, preserving owner text and the exact target. The scheduling setting alone says nothing about running workers. | dashboard, journey.browser |
| Investigate a failed review | The confirmation refers to the current result. A live reservation refers to the next QC. Label an available decision distinctly from ongoing investigation. Retire old acknowledgements. | inspector |
| Scheduling pauses during review | Close the old confirmation and explain that nothing was sent. Only a fresh decision may authorize rework under the new generation. | inspector |
| Approve rework while paused | State that scheduling is paused before and after approval. Distinguish dismissing the receipt from closing the step. Explain where to resume, including the effect on other eligible steps. If resumption is blocked, say so. Approval never resumes the graph on its own. | inspector, journey.browser |
| Refresh immediately after a decision | A read can race the new revision. Keep the receipt and guidance, disable unverified actions and retry the read. Announce repeated failures without claiming a disconnect. Preserve the full goal once if the requirement repeats it. | inspector, journey.browser |
| Decide whether to resume | Show the permitted pause reason in the Home card and its confirmation. If the cause is withheld, say that it is unavailable. Extra QC capacity still requires a separate authorized action. | chat-cards |
| Inspect a reviewed step | Show the sealed review summary, commit and changed paths above the history. If a list cannot be read, do not imply it is empty. Keep the exact review even past the history window. | inspector, tests/roam-node.test.mjs |
| Return to the conversation | Show a local result without depending on an AI summary. A changed, missing or stale report withdraws its details. The graph and overview say Completed only for verified completion. | chat-cards, dashboard, tests/roam-home.test.mjs |

## Completion and evidence

The [Lean model](../../formal/RoamResults.lean) requires a nonempty set of selected steps with unique IDs. The report must contain the same step, QC run and commit triples in any order, for the same revision and scheduling generation. Ongoing work, unresolved investigation, outstanding approval or an unsealed session blocks completion. The [adapter](../../formal/roam-results.mjs) checks 1,680 combinations against the shared Home and graph predicate. The host supplies the selected steps, recorded run phases and verification evidence.

An individual step can have a useful result before the workflow is complete. Its file list describes the exact reviewed commit. A missing worktree can make the list unavailable. Show at most 40 paths and label any truncation. File contents, raw Git patches and private tool output stay outside the dashboard feed.

## Reproduction

Run the [Roam Chromium suite](../../roam/test/journey.browser.mjs) with the prerequisites in the [development guide](../../roam/README.md#development). The test uses a fresh Pi Roam owner, a disposable Git repository, the Studio host, real worker tools and a separate QC session. Only model replies are scripted. The desktop and phone sizes run in Chromium. This is a reproducible walkthrough, with no claims about a physical phone, a live model or a user study.
