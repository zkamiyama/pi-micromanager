import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { PHONE } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { waitFor, within } from "@testing-library/dom";
import { Roles } from "../roles.tsx";
import type { RoleSettings, RolesApi } from "../roles-api.ts";
import type { AttemptLimit, WorkspaceCall } from "../workspace-api.ts";

const defaults: RoleSettings = {
	revision: "v1",
	models: [
		{ provider: "pi", model: "first" },
		{ provider: "pi", model: "second" },
		{ provider: "agy", model: "default" },
	],
	roles: { home: null, planner: 0, implementer: 0, qc: 1, architect: 0, supervisor: null },
	projectRoles: [],
	overridden: false,
};
let page: PageStandIns;
beforeEach(async () => {
	page = await pageStandIns({ builtIns: ["things", "transcript", "mentions", "preferences"] }, context);
});
afterEach(async () => await page.close(context));

async function choose(label: string, name: string) {
	await page.user.click(await page.screen.findByRole("button", { name: new RegExp(`^${label}`) }));
	await page.user.click(await page.screen.findByRole("menuitemradio", { name }));
}

it("reviews a project attempt limit on mobile and reloads rather than replaying an uncertain reset", async () => {
	page.behavior.setViewport(PHONE);
	const writes: unknown[] = [];
	let value: AttemptLimit = {
		project: "alpha",
		version: "v1",
		limit: null,
		inherited: 6,
		choices: [5, 6, 7].map((attempts) => ({ attempts, qcRounds: attempts, stop: 5 })),
	};
	const call = (async (op: string, input: unknown) => {
		if (op === "roles.list") return defaults;
		if (op === "attempts.get") return value;
		assert.equal(op, "attempts.set");
		writes.push(input);
		if (writes.length > 1) throw Error("lost");
		value = { ...value, limit: 7, version: "v2" };
		return value;
	}) as WorkspaceCall;
	page.render(<Roles project="alpha" instance="studio" call={call} ja={false} />);
	await page.user.click(await page.screen.findByText("Implementation attempt limit"));
	const pick = async (name: string) => {
		await page.user.click(await page.screen.findByRole("button", { name: /^Attempts per step/ }));
		await page.user.click(within(await page.screen.findByRole("dialog")).getByRole("button", { name }));
	};
	await pick("7");
	await page.user.click(page.screen.getByRole("button", { name: "Review limit" }));
	const sheet = within(await page.screen.findByRole("dialog"));
	assert.ok(sheet.getByText("alpha · 6 → 7"));
	assert.ok(sheet.getByText(/7 QC rounds.*5 unsuccessful/));
	assert.deepEqual(writes, []);
	await page.user.click(sheet.getByRole("button", { name: "Save limit" }));
	await page.screen.findByText("Limit saved for new DAGs.");
	assert.deepEqual(writes, [{ project: "alpha", version: "v1", limit: 7 }]);
	await pick("Default (6)");
	await page.user.click(page.screen.getByRole("button", { name: "Review limit" }));
	await page.user.click(
		within(await page.screen.findByRole("dialog")).getByRole("button", { name: "Restore default" }),
	);
	await page.user.click(await page.screen.findByRole("button", { name: "Reload limit" }));
	await page.screen.findByText(/7 QC rounds/);
	assert.deepEqual(writes[1], { project: "alpha", version: "v2", limit: null });
	assert.equal(writes.length, 2);
});

it("requires an exact review for five roles and confirms project reset on a phone", async () => {
	page.behavior.setViewport(PHONE);
	const writes: RolesApi["roles.save"][0][] = [];
	const call = (async (op: string, input: RolesApi["roles.save"][0]) => {
		assert.equal(input.project, "alpha");
		if (op === "roles.list") return defaults;
		if (op === "roles.check") return { conflict: null };
		assert.equal(op, "roles.save");
		writes.push(input);
		return { ...defaults, roles: input.roles ?? defaults.roles, revision: "v2", overridden: !!input.roles };
	}) as WorkspaceCall;
	page.render(<Roles project="alpha" instance="studio" call={call} ja={false} />);
	await page.user.click(await page.screen.findByRole("button", { name: /^Planner/ }));
	const picker = within(await page.screen.findByRole("dialog"));
	assert.equal(picker.queryByRole("button", { name: /agy/ }), null);
	assert.ok(document.querySelector("[data-mm-roles=ready] [data-mm-role=planner]"));
	assert.ok(document.querySelector('[data-pick-option="planner-1"]'));
	await page.user.click(picker.getByRole("button", { name: "pi / second" }));
	await page.screen.findByText(/pins all five/);
	const save = page.screen.getByRole("button", { name: "Save roles" });
	await page.user.click(save);
	let dialog = within(await page.screen.findByRole("dialog"));
	assert.ok(dialog.getByText("alpha"));
	assert.ok(dialog.getByText("Planner"));
	await page.user.click(dialog.getByRole("button", { name: "Cancel" }));
	await waitFor(() => assert.equal(page.screen.queryByRole("dialog"), null));
	assert.deepEqual(writes, []);
	await page.user.click(save);
	dialog = within(await page.screen.findByRole("dialog"));
	await page.user.click(dialog.getByRole("button", { name: "Save roles" }));
	await page.screen.findByText("Saved for future work.");
	assert.ok(document.querySelector("[data-mm-roles-saved=saved]"));
	assert.deepEqual(writes, [{ project: "alpha", revision: "v1", roles: { ...defaults.roles, planner: 1 } }]);
	await page.user.click(await page.screen.findByRole("button", { name: "Reset roles" }));
	dialog = within(await page.screen.findByRole("dialog"));
	await page.user.click(dialog.getByRole("button", { name: "Reset roles" }));
	await page.screen.findByText("Roles reset.");
	assert.deepEqual(writes[1], { project: "alpha", revision: "v2", roles: null });
});

it("blocks an inherited QC conflict and preserves only this Studio's matching unsaved choices", async () => {
	const call = (async (op: string) => {
		if (op === "roles.list") return defaults;
		assert.equal(op, "roles.check");
		return { conflict: { project: "alpha", issue: "qc" } };
	}) as WorkspaceCall;
	const show = (project: string, instance = "studio") =>
		page.render(<Roles instance={instance} project={project} ja={true} call={call} />);
	show("");
	await choose("実装", "pi / second");
	await page.screen.findByText(/実装と QC/);
	assert.match(page.screen.getByRole("alert").textContent ?? "", /alpha/);
	assert.equal((page.screen.getByRole("button", { name: "設定を保存" }) as HTMLButtonElement).disabled, true);
	show("alpha");
	await waitFor(() => assert.match(page.screen.getByRole("button", { name: /^実装/ }).textContent ?? "", /first/));
	show("");
	await page.screen.findByText(/実装と QC/);
	show("", "new");
	await waitFor(() => assert.match(page.screen.getByRole("button", { name: /^実装/ }).textContent ?? "", /first/));
});

it("rechecks an uncertain save and never replays stale choices after the catalog changed", async () => {
	let writes = 0;
	const call = (async (op: string) => {
		if (op === "roles.list")
			return writes
				? { ...defaults, revision: "other", models: [defaults.models[1], defaults.models[0], defaults.models[2]] }
				: defaults;
		if (op === "roles.check") return { conflict: null };
		writes++;
		throw Error("lost reply");
	}) as WorkspaceCall;
	page.render(<Roles project="" instance="studio" call={call} ja={false} />);
	await choose("Planner", "pi / second");
	await page.screen.findByText(/projects that inherit/);
	await page.user.click(page.screen.getByRole("button", { name: "Save roles" }));
	const dialog = within(await page.screen.findByRole("dialog"));
	assert.equal(dialog.queryByText("Home"), null);
	await page.user.click(dialog.getByRole("button", { name: "Save roles" }));
	await page.screen.findByText(/Save not confirmed/);
	await page.user.click(page.screen.getByRole("button", { name: "Reload settings" }));
	await page.screen.findByText(/Discard the old edits/);
	assert.equal((page.screen.getByRole("button", { name: "Save roles" }) as HTMLButtonElement).disabled, true);
	assert.equal(writes, 1);
});

it("keeps repeated catalog names distinct in the native picker and changes nothing before approval", async () => {
	const checks: number[] = [];
	const call = (async (op: string, input: RolesApi["roles.check"][0]) => {
		if (op === "roles.list") return { ...defaults, models: [...defaults.models, defaults.models[0]] };
		assert.equal(op, "roles.check");
		if (input.roles.planner !== null) checks.push(input.roles.planner);
		return { conflict: null };
	}) as WorkspaceCall;
	page.render(<Roles project="alpha" instance="studio" call={call} ja={false} />);
	await page.screen.findByRole("button", { name: /^Planner/ });
	assert.equal(page.screen.queryByRole("button", { name: "Save roles" }), null);
	await choose("Planner", "pi / first · #4");
	await page.screen.findByText(/pins all five/);
	assert.equal(checks.at(-1), 3);
	await page.user.click(page.screen.getByRole("button", { name: "Discard changes" }));
	assert.match(page.screen.getByRole("button", { name: /^Planner/ }).textContent ?? "", /#1/);
	assert.equal(page.screen.queryByRole("button", { name: "Save roles" }), null);
});

it("waits for a save across visits before loading settings again, without blocking another project", async () => {
	const gate = Promise.withResolvers<void>();
	let stored = defaults;
	let writes = 0;
	let reads = 0;
	const call = (async (op: string, input: RolesApi["roles.save"][0]) => {
		if (op === "roles.list") {
			if (input.project === "beta") return defaults;
			reads++;
			return stored;
		}
		if (op === "roles.check") return { conflict: null };
		assert.equal(op, "roles.save");
		writes++;
		await gate.promise;
		stored = { ...defaults, revision: "v2", overridden: true, roles: { ...defaults.roles, planner: 1 } };
		return stored;
	}) as WorkspaceCall;
	const show = (project: string) => page.render(<Roles project={project} instance="studio" call={call} ja={false} />);
	show("alpha");
	await choose("Planner", "pi / second");
	await page.screen.findByText(/pins all five/);
	await page.user.click(page.screen.getByRole("button", { name: "Save roles" }));
	const dialog = within(await page.screen.findByRole("dialog"));
	await page.user.click(dialog.getByRole("button", { name: "Save roles" }));
	await waitFor(() => assert.equal(writes, 1));
	const initialReads = reads;
	show("beta");
	await page.screen.findByRole("button", { name: /^Planner/ });
	show("alpha");
	try {
		await waitFor(() => assert.ok(reads > initialReads || page.screen.queryByText(/Saving/)));
		assert.equal(reads, initialReads);
		assert.ok(!page.screen.queryByRole("button", { name: "Save roles" }));
	} finally {
		gate.resolve();
	}
	await page.screen.findByText(/All roles are pinned/);
	assert.match(page.screen.getByRole("button", { name: /^Planner/ }).textContent ?? "", /second/);
	assert.equal(reads, initialReads + 1);
	assert.equal(writes, 1);
});

it("limits effort to the selected model and clears the draft level on a model switch", async () => {
	const efforts = { home: null, planner: "high", implementer: "low", qc: "off", architect: null, supervisor: null };
	const writes: RolesApi["roles.save"][0][] = [];
	const call = (async (op: string, input: RolesApi["roles.save"][0]) => {
		if (op === "roles.list") return { ...defaults, levels: [["low", "high"], ["off"], []], efforts };
		if (op === "roles.check") return { conflict: null };
		writes.push(input);
		return { ...defaults, roles: input.roles, efforts: input.efforts };
	}) as WorkspaceCall;
	page.render(<Roles project="alpha" instance="studio" call={call} ja={false} />);
	await page.screen.findByText("Models by role");
	const control = (role: string) => document.querySelector<HTMLElement>(`[data-mm-effort=${role}]`);
	assert.equal(control("home"), null);
	assert.equal(control("supervisor"), null);
	assert.match(control("planner")?.textContent ?? "", /high/);
	await choose("Planner", "pi / second");
	assert.match(control("planner")?.textContent ?? "", /Default/);
	await page.user.click(control("planner") as HTMLElement);
	assert.equal(document.querySelector('[data-pick-option="high"]'), null);
	await page.user.click(await page.screen.findByRole("menuitemradio", { name: "off" }));
	const save = page.screen.getByRole("button", { name: "Save roles" });
	await waitFor(() => assert.equal((save as HTMLButtonElement).disabled, false));
	await page.user.click(save);
	await page.user.click(within(await page.screen.findByRole("dialog")).getByRole("button", { name: "Save roles" }));
	await page.screen.findByText("Saved for future work.");
	assert.deepEqual(writes[0]?.efforts, { ...efforts, planner: "off" });
});
