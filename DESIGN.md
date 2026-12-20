---
version: alpha
name: Micromanager Studio
description: A multilingual operations console for supervising concurrent Pi agents.
colors:
  canvas: "#101217"
  activity: "#13161D"
  chrome: "#191D26"
  elevated: "#1C202B"
  line: "#2A303C"
  ink: "#E4E9F2"
  muted: "#A0ABBD"
  primary: "#B7ABFF"
  selection: "#27243E"
  hover: "#232937"
  running: "#7CC9FF"
  success: "#68DBB7"
  attention: "#FFCB76"
  error: "#FF899D"
  focus: "#B7ABFF"
  control-border: "#8190A7"
typography:
  body:
    fontFamily: 'system-ui, "Yu Gothic UI", "Noto Sans JP", sans-serif'
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.38
  heading:
    fontFamily: 'system-ui, "Yu Gothic UI", "Noto Sans JP", sans-serif'
    fontSize: 13px
    fontWeight: 600
    lineHeight: 1.38
  data:
    fontFamily: 'ui-monospace, Consolas, monospace'
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.33
spacing:
  base: 2px
  inline: 4px
  cell: 6px
  panel: 8px
  section: 12px
  compact: 24px
  standard: 32px
  touch: 44px
  toolbar: 28px
rounded:
  flat: 0px
  control: 5px
  node: 7px
  dialog: 10px
components:
  activity-row:
    backgroundColor: "{colors.activity}"
    textColor: "{colors.ink}"
    height: "{spacing.compact}"
    paddingInline: "{spacing.cell}"
    typography: "{typography.body}"
  selected-row:
    backgroundColor: "{colors.selection}"
    textColor: "{colors.ink}"
    borderColor: "{colors.primary}"
  primary-button:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.canvas}"
    rounded: "{rounded.control}"
    minHeight: "{spacing.compact}"
---

# Micromanager Studio

## Overview

This is the target for the standalone Studio UI. The current card layout predates this guide. Use graphite surfaces, pale violet interaction cues and short English labels. Dark mode is the default. Keep the 24px compact grid even when showing richer content. Put the work itself at the top of the screen. An operator should be able to identify the agent, current action, last result and any required decision without opening a transcript.

Use one aligned row per action. Recover space from outer gutters, repeated labels and nested containers before changing type size. Show a persistent mode label for simulation, local execution or offline history. Keep the project and workflow visible when changing views.

## Colors

Use canvas for tasks and chat, activity for the timeline, chrome for labels and elevated for dialogs. Separate work areas with small luminance changes. Avoid pure black, pure white and large saturated surfaces. Draw one shared 1px divider between adjacent panes. The line token is decorative. Use control-border for required field boundaries. Use ink for primary text and muted for metadata. Selected rows use a 2px inset violet edge and a tinted fill. Keyboard focus uses a separate 2px inset outline and remains visible over selection.

| Meaning | Token | Visible companion |
| --- | --- | --- |
| In progress | running | Progress icon and Running |
| Completed successfully | success | Check and Done |
| Blocked on a person | attention | Pause symbol and Approval |
| Failed or returned by QC | error | Cross and Failed or Rework |
| Waiting on dependencies | muted | Clock and Blocked |

Keep agent names neutral. Add a consistent 16px monogram beside the name in tables and a 21px version in chat. Use restrained two-tone fills, with a stable hue for each agent. Keep initials out of the timeline when names already fit. Give status the strongest color on the row. Never use a colored dot alone. Retain the status text in forced colors. Maintain at least 4.5:1 for ordinary text and 3:1 for essential UI boundaries and focus. Measure against the actual background, including selected rows.

## Typography

Use the body style for English actions and controls. Use heading weight for active tabs, section titles and counts. Reserve data for times, IDs, file paths, durations and numeric deltas. Use tabular digits, right-align counts and align timestamps vertically. Never apply negative tracking to Japanese. Body lines are about 18px tall. Use 14px/21px for long explanations, diffs and decision text. Keep the browser root size user-controlled and scale text in rem. Row metrics are minimums at default zoom. Let rows grow for enlarged text.

## Layout

All dimensions are CSS pixels and include borders. Apply border-box. The desktop shell fills the viewport with zero outside margin. Each scrollable pane owns its scroll position and sticky column labels. Align columns on a 2px scale with single-pixel rules. Avoid a second page scrollbar.

| Surface | Compact desktop | Behavior |
| --- | --- | --- |
| Context and controls | 28 | One strip for workflow selection, mode, filters, density and pending decisions |
| Column labels | 24 | Sticky column labels double as pane labels |
| Data row | 24 | 6 horizontal inset, 4 between icon and label, zero row gap |
| Detail pane | 8 inset | 12 between sections, 4 between fields |


**Every persistent element must help the operator act, interpret a row or notice a problem.** No brand header, welcome copy, separate view banner, summary cards, duplicate pane titles, legend or status footer. The 28px strip is the entire desktop navigation budget. Combine project and workflow selection with a compact view switcher. Move infrequent actions into a keyboard-accessible menu. Show no healthy-connection banner. Surface disconnection, unsynced state, lost history and new events only when relevant, beside the affected view. Keep execution mode and the active target visible. On phones keep a short target identifier in the selector and expose the full target before any write.

Compact is the fine-pointer default. Standard uses 32px data rows and matching column headers. Persist density locally across views. Touch uses at least 44px for actionable rows and controls. Do not shrink the desktop hit area below 24 by 24, even for a 14px icon. Let toolbars wrap when needed.

- At 1280px and up, split the workspace between a flexible task table and Activity at clamp(480px, 40vw, 560px). Put agent selection in the control strip. A short roster must never reserve an entire vertical column. Use the recovered width for the role, full task names and event descriptions. Show details in a dismissible drawer.
- At 960–1279px, keep Activity at 360px and drop the role column first.
- Below 960px, switch between tasks and Activity in one pane. Keep selection and scroll offsets. Below 480px, place time and agent above the action if necessary. Move IDs and durations to details first. Preserve decisions, failure states and accessible labels.
- At 1440 × 900, subtract 28px for controls and 24px for column labels. The remaining 848px fits 35 complete compact rows. Standard fits 26 rows after its 32px column labels. At 1366 × 768, 716px fits 29 compact rows. Use at least 40 sample items to test capacity. Count fully visible rows after subtracting all sticky UI.

## Elevation & Depth

Keep tables, toolbars and panes flat. Use an inset edge for selection. Reserve a subtle shadow for temporary menus and drawers. Restrict gradients to a subtle tint in the toolbar, identity marks, duration bars and low-opacity warning edges. Avoid bloom, frosted panes, nested cards and oversized avatars.

## Shapes

Use square pane edges, 5px control corners, 14px line icons and 1px rules. Give the entire row one activation target. Put secondary operations in the inspector. Keep destructive controls separate from selection.

## Motion & Micro-interaction

Update an in-flight row in place. Keep columns stable as counters grow. Limit hover and selection feedback to 100ms. Respect reduced motion. Never animate rows into a different sort position while the operator is reading.

Use Tab for pane controls, arrow keys within a composite list, Enter for details and Escape to restore prior focus. Make every action available without hover. Keep a visible focus marker. Announce changes to the pending decision count politely. Avoid announcing every tool delta.

## Voice & Content Strategy

Write short English action labels with a concrete object. Use “2 auth tests failed” for a specific failure. Distinguish a command request from an executed command. Show Unknown when evidence is incomplete. Never infer test success from a tool merely ending. Keep raw arguments, secrets and private reasoning out of the feed. Show long paths and unabridged public evidence in details. Use a middle ellipsis for paths and retain the filename. Never truncate a decision target in the confirmation view.

## Components

### Orchestra and Activity

The table answers who is doing what now. The vertical Activity pane records what changed. Display time, agent, action, outcome and optional duration. Use a thin vertical guide with small status marks. Keep chronological order, newest at the bottom. Expose all agents, one agent and important events as filters. Keep the global approval count visible through filters.

- Match start and end using workflow, run, session and tool call identity. Deduplicate delivery by event ID. Never guess a match from a tool name alone. Mark unmatched history as incomplete.
- Collapse adjacent successful reads or searches within the same run, task and agent. Show the count and expand to the original ordered entries. End a group on another actor, different operation, failure, retry, handoff, approval, intervention, commit or QC outcome. Keep these boundaries individually visible.
- Follow the latest item only while pinned to the bottom. On scroll back, preserve the anchor and show the unseen count. Reconnect without duplicate rows. Mark retention gaps explicitly. The existing 60-event session window cannot certify a complete audit history.
- Separate the visual feed from execution authority. Selecting an item opens evidence. Only Review can submit a decision after revalidating its scope.

### Shared control panel

Organize navigation as Workspace → Project → Task → Working DAG. Workspace is the cross-project conversation and notification inbox. Keep a house icon with the outstanding count and a localized tooltip available while inspecting any project. Distinguish this count from approvals for the selected task.

- Display the current project beside the workspace composer. Resolve references to “this project” when parsing the request. Keep explicit destinations visible in the plan. Separate multiple requests into editable project and task pairs. Mark new projects before creation. Ask for the exact target of ambiguous references.
- Show the plan before starting work. Bind each launch to a distinct project and task. Link each result back to its graph. A project in a demo is an in-memory record. A live adapter needs separately authorized repository and execution boundaries.
- Collect approval requests and failures from every project, including those outside the current view. Open the exact task and operation when a notification is selected. Never convert a general conversation message into approval for an external operation. Preserve explicit confirmation and revalidation in Review.

A project selects a repository. A task identifies an independent work objective in that project. Its working graph contains nodes assigned to agents. Keep the project and task selectors visible, with stable task codes and human-readable titles. Use Nodes, DAG and Review as accessible names for icon-only views. Keep each conversation inside its node.

- Only offer tasks in the active project. Remember the last monitored task for each project. Switching context never authorizes or pauses an operation. Key graph layout, camera, filters, drafts, reviews, activity and selection by project and task. Include run and node identity wherever the data is specific to a particular attempt. Never use a node number alone to route an update.
- Prefer recognizable icons for graph controls. Keep English labels on consequential decisions and state text. Use localized tooltips on hover and keyboard focus. Default to Japanese and offer English in the language selector. Keep the tooltip language separate from source code, agent output and the English UI. Give icon-only actions accessible names.
- Test with repeated node IDs across projects. Switch away with a pending approval, an unsent draft and a customized layout. Verify isolation, then restore the original context and check that its background events arrived.

Open the graph by default. Use the selected node as the entry point to its conversation. Use text with line icons where space permits. Use the entire canvas by default. The optional right pane is reserved for Activity. Keep the conversation inside the node at every viewport size. On phones use two compact rows of controls with 44px touch targets. Keep the mode label visible. Preserve the chosen task when switching views. Matching timeline events share the selection tint. Highlight a related row on hover without changing selection.

- Tasks use quiet horizontal separators, aligned technical values and flat state labels. Use a restrained tinted edge for failures or pending actions. Reserve violet for interaction and selection.
- Activity uses a vertical guide behind tool icons. Pair a short duration bar with seconds in digits. Use a common scale within each window. Show a dash for unknown durations. A duration bar never represents completion percentage.
- Each node contains a compact, independently scrollable public transcript with minute and second timestamps, an agent, task identity, status, and a fixed bottom line showing the current operation or blocking reason. Update the bottom line even when earlier messages are being read. Keep each scroll anchor and unread count independent. Never present a human instruction as a running command.
- Place the recipient, timing and message input in each node. Enter submits, Shift+Enter inserts a line break and Japanese IME composition must finish first. Expand a node in place for full timestamps, code and signed changes. Escape restores the previous viewport. Isolate drafts, scroll offsets and unread state by workflow, task and run.
- Double-click a node header or transcript to maximize the node in place. Support Enter on its header and a maximize icon for touch. Keep the graph mounted. Use one left-aligned conversation from the window edge with a bottom composer. Show history, tool output and diffs in this single stream. Search in place using the search icon or Ctrl/Cmd+F. Jump between matches without duplicating the history in a second pane. Keep the active project, task and node visible. Preserve drafts and live updates without moving the reading position.
- Animate from the actual node bounds after pan and zoom to the window bounds in 205ms. Restore in 165ms with Escape, the restore icon or a double-click on the maximized title bar. Preserve the original graph position and zoom. Skip both animations under reduced motion.
- Start in free layout with prerequisites upstream and visible arrowheads. Drag a title to reposition its node, or focus it and use the arrow keys. Keep manual coordinates separate from the optional locked grid. Provide a reset to the initial layout. The example uses 294 × 222px nodes. Recompute endpoints during a drag. Distinguish incoming violet and outgoing blue links with arrows and clickable task numbers.
- Anchor wheel zoom at the pointer. Scroll inside long logs first. Drag empty space to pan. Provide fit, actual size and zoom buttons. On phones start centered on the selected node at readable scale. Keep a synchronized task list and mark missing dependency data.
- Mark simulations persistently. Offer a pause control for the simulated stream. In a live adapter, pausing visual follow must never imply pausing the scheduler. Use public runtime events scoped to the correct run. Never simulate progress to fill a gap in real telemetry.
- Review separates the operation to be authorized from QC results. Keep the exact destination and revision inspectable. Confirm a simulated decision in a distinct second step. Never let simulated decisions reach a live adapter.

### Workflow, Review, Journal and settings

- Workflow uses compact dependency nodes with a short name, state and attempt. Open descriptions on selection. Offer a synchronized list so zooming is optional.
- Review puts pending decisions first. Show agent, operation, workspace, branch, exact revision where applicable and consequences. Separate approval and refusal. Disable submission on stale data. Never preselect approval.
- Journal reuses the event columns with time range, task and outcome filters. Link to captured diffs, evidence and commits when present. Indicate unavailable evidence explicitly.
- Settings aligns labels and fields in two columns, falling back to stacked labels on narrow screens. Keep validation next to the field. Save only intended changes.
- Empty panes show one short reason and the next useful action. Disconnected panes retain the last snapshot with a stale timestamp. Distinguish zero results from an unavailable source.

## Do's and Don'ts

Verify the English UI and Japanese and English tooltips at 1440 × 900, 1366 × 768, 1024 × 768 and 390 × 844. Include long filenames, simultaneous same-tool calls, a failed test, a paused workflow and an approval. Check 200% zoom, keyboard-only navigation, touch, reduced motion and forced colors.

- Require 35 and 29 visible compact Activity rows at the two desktop sizes with default fonts and a single-line fixture.
- Require zero horizontal page overflow. Keep essential state visible without tooltips. Let code scroll inside its own container.
- Verify that a new event never steals focus or moves an older anchored item. Check that all pending approvals remain reachable with an agent filter active.
- Reject whitespace-only section breaks, repeated status pills, decorative charts, raw token streams and shrunk click targets. Allow extra space for confirmation and recovery.

### References

The dimensions above are project decisions. The following sources informed the format, aligned data, operator controls and target sizes.

- [Google Labs DESIGN.md specification](https://github.com/google-labs-code/design.md/blob/main/docs/spec.md)
- [TideTrading](https://github.com/skloxo/TideTrading/blob/main/DESIGN.md)
- [Codex Proxy](https://github.com/icebear0828/codex-proxy/blob/dev/DESIGN.md)
- [Web Terminal](https://github.com/code-yeongyu/web-terminal/blob/main/DESIGN.md)
- [Solvera Markets](https://github.com/densmirnov/solvera-markets/blob/main/DESIGN.md)
- [Carbon table sizing](https://carbondesignsystem.com/components/data-table/style/)
- [W3C target size guidance](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)

### Verification on the working graph

- Keep one shield icon in the node controls and the maximized conversation. Use the same run inspector in both places. Present criterion verdicts first, followed by evidence, dependencies, role instructions and the initial task input. Show exact revisions and distinguish a model verdict from a sealed decision.
- On Home, allow edits to requirements, exclusions, constraints and criteria before launch. Show the test policy and role models for the selected destination. A separate history action gives the sample size and QC pass rate for each profile version. Use the same localized tooltips as the graph.
