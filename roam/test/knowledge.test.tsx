import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { PHONE } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { waitFor, within } from "@testing-library/dom";
import { Knowledge } from "../knowledge.tsx";
import type { Evidence, KnowledgeApi, Notes } from "../knowledge-api.ts";
import type { WorkspaceCall } from "../workspace-api.ts";

let page: PageStandIns;
const projects = ["blue", "red"];
const empty: Notes = { revision: "v1", items: [], suggestions: [], search: "local" };
let attached: Evidence[];
function show(call: WorkspaceCall, project = "blue", ja = false, instance = "first") {
	page.render(
		<Knowledge
			instance={instance}
			project={project}
			projects={projects}
			call={call}
			ja={ja}
			onAttach={(e) => attached.push(e)}
		/>,
	);
}
beforeEach(async () => {
	attached = [];
	page = await pageStandIns({ builtIns: ["things", "transcript", "mentions", "preferences"] }, context);
});
afterEach(async () => await page.close(context));

it("edits approved memory, previews locally and confirms deletion before forgetting", async () => {
	const calls: [string, unknown][] = [];
	const note = { id: "note", text: "Test imports", pinned: true, updatedAt: "2026-01-02" };
	const call = (async (op: string, input: KnowledgeApi["knowledge.save"][0]) => {
		if (op !== "knowledge.list") calls.push([op, input]);
		if (op === "knowledge.list" || op === "knowledge.forget") return empty;
		if (op === "knowledge.preview") return { hints: [note], search: "local", memoryDigest: "bound" };
		return { ...empty, revision: input.id ? "v3" : "v2", items: [{ ...note, text: input.text }] };
	}) as WorkspaceCall;
	show(call);
	await page.user.click(await page.screen.findByRole("button", { name: "New note" }));
	await page.user.type(await page.screen.findByRole("textbox", { name: "New note" }), note.text);
	await page.user.click(page.screen.getByRole("checkbox", { name: /Always include/ }));
	await page.user.click(page.screen.getByRole("button", { name: "Save note" }));
	await page.screen.findByText("Note saved.");
	assert.deepEqual(calls[0], ["knowledge.save", { project: "blue", revision: "v1", text: note.text, pinned: true }]);
	await page.user.click(page.screen.getByRole("button", { name: "Preview project notes" }));
	await page.user.type(await page.screen.findByRole("textbox", { name: "Example request" }), "test");
	await page.user.click(page.screen.getByRole("button", { name: "Preview notes" }));
	assert.ok(within(await page.screen.findByRole("dialog")).getByText(note.text));
	await page.user.click(page.screen.getByRole("button", { name: "Close preview" }));
	await waitFor(() => assert.equal(page.screen.queryByRole("dialog"), null));
	assert.deepEqual(calls[1], ["knowledge.preview", { project: "blue", revision: "v2", text: "test" }]);
	await page.user.click(page.screen.getByRole("button", { name: /^Test imports/ }));
	await page.user.type(page.screen.getByRole("textbox", { name: "Edit note" }), " again");
	await page.user.click(page.screen.getByRole("button", { name: "Save note" }));
	await page.screen.findByText("Test imports again");
	assert.deepEqual(calls[2], [
		"knowledge.save",
		{ project: "blue", revision: "v2", id: "note", text: "Test imports again", pinned: true },
	]);
	await page.user.click(page.screen.getByRole("button", { name: /^Test imports again/ }));
	await page.user.click(await page.screen.findByRole("button", { name: "Delete" }));
	const dialog = within(await page.screen.findByRole("dialog", { name: "Delete this note?" }));
	assert.ok(dialog.getByText("Test imports again"));
	assert.equal(calls.length, 3);
	await page.user.click(dialog.getByRole("button", { name: "Delete" }));
	await page.screen.findByText("Note deleted.");
	assert.deepEqual(calls[3], ["knowledge.forget", { project: "blue", revision: "v3", id: "note" }]);
});

it("searches across all projects, shows the reviewed excerpt and clears stale attachments on edit", async () => {
	page.behavior.setViewport(PHONE);
	const row = {
		project: "red",
		workflowId: "import",
		taskId: "one",
		runId: "qc",
		attempt: 1,
		headSha: "a".repeat(40),
		outcome: "fail",
		kind: "qc",
		summary: "Rounding problem",
	};
	const calls: unknown[] = [];
	const call = (async (op: string, input: unknown) => {
		calls.push([op, input]);
		return {
			rows: [row],
			excerpt: [
				{ ...row, checks: [{ id: 1, verdict: "fail", file: "file.ts", line: 4, evidence: "Lost precision" }] },
			],
			more: false,
			routing: "home",
			evidenceDigest: "exact",
		};
	}) as WorkspaceCall;
	show(call, "", true);
	const query = await page.screen.findByRole("searchbox", { name: /案件・ファイル/ });
	await page.user.type(query, "rounding");
	await page.user.click(page.screen.getByRole("button", { name: "検索" }));
	await page.screen.findByText(/Lost precision/);
	await page.screen.findByText(/QC · 不合格 · 試行 1/);
	assert.deepEqual(calls, [["knowledge.search", { project: "", query: "rounding" }]]);
	assert.deepEqual(attached, []);
	await page.user.click(page.screen.getByRole("button", { name: "次の目標に添付" }));
	assert.deepEqual(attached, [{ project: "", routing: "home", query: "rounding", evidenceDigest: "exact", count: 1 }]);
	await page.user.type(query, "x");
	assert.equal(page.screen.queryByText(/Lost precision/), null);
	assert.equal(page.screen.queryByRole("button", { name: "次の目標に添付" }), null);
});

it("keeps an unsaved note scoped to the same Studio and refuses to rebase over changes", async () => {
	let revision = "v1";
	const call = (async () => ({ ...empty, revision })) as WorkspaceCall;
	const getNote = async () => {
		await page.user.click(await page.screen.findByRole("button", { name: /New note|Continue draft/ }));
		return (await page.screen.findByRole("textbox", { name: "New note" })) as HTMLTextAreaElement;
	};
	show(call);
	await page.user.type(await getNote(), "Unsaved");
	show(call, "red");
	assert.equal((await getNote()).value, "");
	revision = "v2";
	show(call);
	await page.screen.findByText(/Notes changed/);
	assert.equal((await getNote()).value, "Unsaved");
	await waitFor(() =>
		assert.ok((page.screen.getByRole("button", { name: "Save note" }) as HTMLButtonElement).disabled),
	);
	show(call, "blue", false, "other");
	assert.equal((await getNote()).value, "");
});

it("keeps the draft in the same session when a phone sheet closes and discards it only on request", async () => {
	page.behavior.setViewport(PHONE);
	const calls: string[] = [];
	const call = (async (op: string) => {
		calls.push(op);
		return empty;
	}) as WorkspaceCall;
	show(call);
	await page.user.click(await page.screen.findByRole("button", { name: "New note" }));
	await page.user.type(await page.screen.findByRole("textbox", { name: "New note" }), "A draft");
	await page.user.keyboard("{Escape}");
	await waitFor(() => assert.equal(page.screen.queryByRole("dialog"), null));
	await page.user.click(await page.screen.findByRole("button", { name: "Continue draft" }));
	const input = await page.screen.findByRole("textbox", { name: "New note" });
	assert.equal((input as HTMLTextAreaElement).value, "A draft");
	await page.user.click(page.screen.getByRole("button", { name: "Discard draft" }));
	await page.screen.findByRole("button", { name: "New note" });
	assert.deepEqual([...new Set(calls)], ["knowledge.list"]);
});

it("opens the full note, disables deletion on an unsaved edit and never overwrites a draft", async () => {
	const note = { id: "one", text: "First paragraph. ".repeat(12), pinned: false, updatedAt: "2026-12-14" };
	const call = (async (op: string) => {
		assert.equal(op, "knowledge.list");
		return { ...empty, items: [note] };
	}) as WorkspaceCall;
	show(call);
	const row = await page.screen.findByRole("button", { name: /^First paragraph/ });
	await page.user.click(row);
	const editor = (await page.screen.findByRole("textbox", { name: "Edit note" })) as HTMLTextAreaElement;
	assert.equal(editor.value, note.text);
	await page.user.type(editor, "New paragraph.");
	assert.ok((page.screen.getByRole("button", { name: "Delete" }) as HTMLButtonElement).disabled);
	await page.user.keyboard("{Escape}");
	await page.screen.findByRole("button", { name: "Continue draft" });
	assert.ok((row as HTMLButtonElement).disabled);
	await page.user.click(page.screen.getByRole("button", { name: "Continue draft" }));
	const draft = (await page.screen.findByRole("textbox", { name: "Edit note" })) as HTMLTextAreaElement;
	assert.equal(draft.value, `${note.text}New paragraph.`);
	await page.user.click(page.screen.getByRole("button", { name: "Discard draft" }));
	await page.screen.findByRole("button", { name: "New note" });
	assert.equal((row as HTMLButtonElement).disabled, false);
});

it("waits for a pending note save on return and reads back the new revision exactly once", async () => {
	const gate = Promise.withResolvers<void>();
	let notes = empty;
	let writes = 0;
	let reads = 0;
	const call = (async (op: string, input: KnowledgeApi["knowledge.save"][0]) => {
		if (op === "knowledge.list") {
			if (input.project === "red") return empty;
			reads++;
			return notes;
		}
		assert.equal(op, "knowledge.save");
		writes++;
		await gate.promise;
		notes = {
			...empty,
			revision: "v2",
			items: [{ id: "one", text: input.text, pinned: false, updatedAt: "2026-12-23" }],
		};
		return notes;
	}) as WorkspaceCall;
	show(call);
	await page.user.click(await page.screen.findByRole("button", { name: "New note" }));
	await page.user.type(await page.screen.findByRole("textbox", { name: "New note" }), "Check dates");
	await page.user.click(page.screen.getByRole("button", { name: "Save note" }));
	await waitFor(() => assert.equal(writes, 1));
	assert.doesNotMatch(JSON.stringify(window.localStorage), /Check dates/);
	const initialReads = reads;
	show(call, "red");
	await page.user.click(await page.screen.findByRole("button", { name: "New note" }));
	await page.user.type(await page.screen.findByRole("textbox", { name: "New note" }), "Red edits");
	show(call);
	try {
		await waitFor(() => assert.ok(reads > initialReads || page.screen.queryByText(/Saving/)));
		assert.equal(reads, initialReads);
		assert.ok(!page.screen.queryByRole("button", { name: "Continue draft" }));
	} finally {
		gate.resolve();
	}
	await page.screen.findByRole("button", { name: /^Check dates/ });
	assert.equal(reads, initialReads + 1);
	assert.equal(writes, 1);
	assert.ok(!page.screen.queryByRole("button", { name: "Continue draft" }));
	await reloadNotes();
	show(call);
	await page.screen.findByRole("button", { name: /^Check dates/ });
	assert.ok(!page.screen.queryByRole("button", { name: "Continue draft" }));
	show(call, "red");
	await page.user.click(await page.screen.findByRole("button", { name: "Continue draft" }));
	await page.screen.findByDisplayValue("Red edits");
	assert.equal(writes, 1);
});

async function reloadNotes() {
	const storage = { ...window.localStorage };
	await page.close(context);
	page = await pageStandIns({ builtIns: ["things", "transcript", "mentions", "preferences"], storage }, context);
}

it("reloads only the owner's note edits and removes them before sending, even if the reply is lost", async () => {
	const note = {
		id: "original",
		text: "Unedited note",
		source: "Host metadata",
		pinned: false,
		updatedAt: "2026-12-21",
	};
	const writes: unknown[] = [];
	let atDispatch = "";
	const call = (async (op: string, input: unknown) => {
		if (op === "knowledge.list") return { ...empty, items: [note] };
		assert.equal(op, "knowledge.save");
		writes.push(input);
		atDispatch = JSON.stringify(window.localStorage);
		throw Error("Acknowledgement lost");
	}) as WorkspaceCall;
	show(call);
	await page.user.type(await page.screen.findByRole("searchbox"), "Private query");
	await page.user.click(await page.screen.findByRole("button", { name: /^Unedited note/ }));
	await page.screen.findByDisplayValue(note.text);
	assert.doesNotMatch(JSON.stringify(window.localStorage), /Unedited note|Host metadata|Private query|original/);
	await page.user.click(page.screen.getByRole("checkbox", { name: /Always include/ }));
	assert.match(JSON.stringify(window.localStorage), /original/);
	assert.doesNotMatch(JSON.stringify(window.localStorage), /Unedited note|Host metadata|Private query/);
	await reloadNotes();
	show(call, "red");
	await page.screen.findByRole("button", { name: "New note" });
	show(call, "blue", false, "another");
	await page.screen.findByRole("button", { name: "New note" });
	show(call);
	const resume = async () => {
		await page.user.click(await page.screen.findByRole("button", { name: "Continue draft" }));
		await page.screen.findByRole("checkbox", { name: /Always include/, checked: true });
		return (await page.screen.findByRole("textbox", { name: "Edit note" })) as HTMLTextAreaElement;
	};
	const field = await resume();
	assert.equal(field.value, note.text);
	await page.user.clear(field);
	await page.user.type(field, "  新しいメモ{Enter}second line  ");
	const text = "  新しいメモ\nsecond line  ";
	assert.equal(field.value, text);
	assert.doesNotMatch(JSON.stringify(window.localStorage), /Unedited note|Host metadata|Private query/);
	await reloadNotes();
	show(call);
	assert.equal((await resume()).value, text);
	assert.deepEqual(writes, []);
	await page.user.click(page.screen.getByRole("button", { name: "Save note" }));
	await page.screen.findByText(/Could not confirm/);
	assert.doesNotMatch(atDispatch, /新しいメモ|original/);
	await reloadNotes();
	show(call);
	await page.screen.findByRole("button", { name: "New note" });
	assert.ok(!page.screen.queryByRole("button", { name: "Continue draft" }));
	assert.deepEqual(writes, [{ project: "blue", revision: "v1", id: note.id, text: text.trim(), pinned: true }]);
});

it("never saves a stale QC draft over a newer revision and forgets it after explicit discard", async () => {
	const suggestion = { runId: "run-one", text: "Proposed by QC", source: "QC source" };
	let revision = "v1";
	const call = (async (op: string) => {
		assert.equal(op, "knowledge.list");
		return { ...empty, revision, suggestions: [suggestion] };
	}) as WorkspaceCall;
	show(call);
	await page.user.click(await page.screen.findByRole("button", { name: /^Proposed by QC/ }));
	const input = await page.screen.findByDisplayValue(suggestion.text);
	assert.doesNotMatch(JSON.stringify(window.localStorage), /Proposed by QC|QC source|run-one/);
	await page.user.clear(input);
	await page.user.type(input, "Owner correction");
	assert.match(JSON.stringify(window.localStorage), /run-one/);
	assert.doesNotMatch(JSON.stringify(window.localStorage), /Proposed by QC|QC source/);
	revision = "v2";
	await reloadNotes();
	show(call);
	await page.screen.findByText(/Notes changed/);
	await page.user.click(page.screen.getByRole("button", { name: "Continue draft" }));
	const restored = await page.screen.findByDisplayValue("Owner correction");
	assert.ok(restored.hasAttribute("readonly"));
	assert.ok(page.screen.getByRole("button", { name: "Save note" }).hasAttribute("disabled"));
	await page.user.click(page.screen.getByRole("button", { name: "Discard draft" }));
	await reloadNotes();
	show(call);
	await page.screen.findByRole("button", { name: "New note" });
	assert.doesNotMatch(JSON.stringify(window.localStorage), /Owner correction|run-one/);
});
