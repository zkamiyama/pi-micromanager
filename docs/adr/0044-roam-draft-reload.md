# 0044. Restore unsent edits in Pi Roam

A browser reload should preserve the owner's work without repeating a request. This changes the storage policy in [ADR 0042](0042-roam-workspace.md) and [ADR 0043](0043-roam-owner-continuity.md). Studio still owns all execution receipts and decisions.

## What can return

Use Pi Roam's versioned page slots. The SDK scopes each record to the person in this browser. Give the owner's words the SDK's last eviction priority. Include the connected Studio instance in every editor key.

| Editor | Additional identity | On return |
| --- | --- | --- |
| Goal | Project and, for Coding, workspace, session and conversation | Share text between the sheet and inline editor. A direct workspace visit has its own entry. A start screen has a workspace and empty session and conversation. |
| Manual plan | Request ID and ordered destinations | Ask Studio for the current review, then overlay the edited fields. Never restore a ticket. |
| Home | Project, workflow, return binding and question | Keep clarification and discussion separate. A consultation also matches the post and recipient. |
| Live instruction or investigation | Project, workflow and step | Switching steps preserves each draft and the instruction's delivery timing. Verify the step before showing a read-only copy when editing is unavailable. A new worker cannot inherit an old instruction. |
| Future graph | Project, workflow, revision and scheduling generation | Apply only the edits to the fresh graph. With a changed version, offer a copy for review. |
| Note | Project, revision and optional note or suggestion ID | Fetch the current note. An old revision requires review. Pinning alone saves no note text. |

Stored text is local browser data. A person with access to that browser profile may be able to read it. A new Studio instance starts a separate set of editors. Clearing site data or exhausting storage can lose drafts. When a save fails, show a warning and keep the open editor usable. Independent tabs do not synchronize their live input.

## Submission order

1. Match the editor and its current contents against what the owner reviewed. Clear the stored draft synchronously when dispatch begins. Canceling a confirmation before dispatch leaves the words intact.
2. Send one command. The launch tracker looks up the receipt by ID after a reload. No render, poll or restoration can turn that ID into a send.
3. Treat a missing acknowledgement as uncertain. Keep any retry state on the open page. A delayed success cannot clear text entered after the request. Explicitly revising a planless request on the same page can put the original words back in an empty editor.

The device does not store preview tickets, evidence selections, discussion history or model credentials in drafts. Saving text does not authorize delivery. The host rechecks the current review, routing, revision and permissions.

## Verification

[Keyboard tests](../../roam/test/focus.test.tsx) check the event target and the focused editor independently of IME composition. Neither can yield arrow keys to graph navigation while editing. [Step tests](../../roam/test/inspector.test.tsx) switch between two drafts, suspend editing and restore the original text without sending. The [Chromium test](../../roam/test/inspector.browser.mjs) moves the caret in a live instruction, visits a second step and returns before sending.

[RoamDraft.lean](../../formal/RoamDraft.lean) proves isolation and retirement for an abstract editor. [The adapter](../../formal/roam-draft.mjs) compares the actual keys and transitions with 210 model cases. [Page tests](../../roam/test/reload.test.tsx) open independent SDK page hosts with the same browser records, change users and simulate acknowledgement loss and storage refusal. The Chromium suites reload the running app in Coding and in a two-project workspace. Model responses are scripted.
