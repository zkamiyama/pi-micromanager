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
	await page.user.type(await page.screen.findByRole("textbox", { name: "New note" }), note.text);
	await page.user.click(page.screen.getByRole("checkbox", { name: /Always include/ }));
	await page.user.click(page.screen.getByRole("button", { name: "Save note" }));
	await page.screen.findByText("Note saved.");
	assert.deepEqual(calls[0], ["knowledge.save", { project: "blue", revision: "v1", text: note.text, pinned: true }]);
	await page.user.type(page.screen.getByRole("textbox", { name: /Preview Home/ }), "test");
	await page.user.click(page.screen.getByRole("button", { name: "Preview notes" }));
	await waitFor(() => assert.equal(page.screen.getAllByText(note.text).length, 2));
	assert.deepEqual(calls[1], ["knowledge.preview", { project: "blue", revision: "v2", text: "test" }]);
	await page.user.click(page.screen.getByRole("button", { name: "Edit" }));
	await page.user.type(page.screen.getByRole("textbox", { name: "Edit note" }), " again");
	await page.user.click(page.screen.getByRole("button", { name: "Save note" }));
	await page.screen.findByText("Test imports again");
	assert.deepEqual(calls[2], [
		"knowledge.save",
		{ project: "blue", revision: "v2", id: "note", text: "Test imports again", pinned: true },
	]);
	await page.user.click(page.screen.getByRole("button", { name: "Delete" }));
	const dialog = within(await page.screen.findByRole("dialog"));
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
	const query = await page.screen.findByRole("textbox", { name: /案件・ファイル/ });
	await page.user.type(query, "rounding");
	await page.user.click(page.screen.getByRole("button", { name: "検索" }));
	await page.screen.findByText(/Lost precision/);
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
	const getNote = async () => (await page.screen.findByRole("textbox", { name: "New note" })) as HTMLTextAreaElement;
	show(call);
	await page.user.type(await getNote(), "Unsaved");
	show(call, "red");
	await waitFor(async () => assert.equal((await getNote()).value, ""));
	revision = "v2";
	show(call);
	await page.screen.findByText(/Notes changed/);
	assert.equal((await getNote()).value, "Unsaved");
	await waitFor(() =>
		assert.ok((page.screen.getByRole("button", { name: "Save note" }) as HTMLButtonElement).disabled),
	);
	show(call, "blue", false, "other");
	await waitFor(async () => assert.equal((await getNote()).value, ""));
});
