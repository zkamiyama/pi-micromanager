import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { PHONE } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { useEffect } from "react";
import { Goal } from "../goal.tsx";
import { activity, state, Tracker } from "../launch.tsx";
import type { PlanStep, WorkspaceCall } from "../workspace-api.ts";

it("keeps the draft when changing language, localizes the invalid field and accepts Japanese separators", async () => {
	const page = await pageStandIns({ builtIns: ["things", "preferences"] }, context);
	try {
		page.behavior.setViewport(PHONE);
		const { user, screen } = page;
		const steps: PlanStep[] = ["Read", "Test", "Build"].map((title) => ({
			title,
			requirements: "Report",
			constraints: "Local",
			nonGoals: "Publishing",
			criteria: ["Offline", "Read only"],
			after: [],
		}));
		const launches: PlanStep[][][] = [];
		const call = (async (op: string, input: { steps: PlanStep[][] }) => {
			if (op === "goal.context") return {};
			assert.equal(op, "goal.start");
			launches.push(input.steps);
			return { phase: "starting" };
		}) as WorkspaceCall;
		function Editor({ ja }: { ja: boolean }) {
			const [, launch] = usePageSlot(activity);
			const [, review] = usePageSlot(state, "studio-id");
			useEffect(() => {
				launch("-id");
				review({
					phase: "review",
					message: "Plan",
					ticket: "review",
					tasks: [{ project: "site", goal: "Fix site", create: false, steps }],
				});
			}, [launch, review]);
			return <Goal instance="studio" project="site" call={call} ja={ja} evidence={undefined} detach={() => {}} />;
		}
		page.render(<Editor ja={false} />);
		const field = (await screen.findAllByRole("textbox", { name: "Prerequisite step numbers" }))[2];
		await user.type(field, "1,1");
		await screen.findByText(/without duplicates/);
		await user.click(screen.getByRole("button", { name: "Cancel" }));
		await screen.findByRole("dialog", { name: "Discard your plan edits?" });
		await user.keyboard("{Escape}");
		await screen.findByDisplayValue("1,1");
		assert.equal(launches.length, 0);
		assert.ok((screen.getByRole("button", { name: "Run Task Graph" }) as HTMLButtonElement).disabled);
		page.render(<Editor ja={true} />);
		const jp = (await screen.findAllByRole("textbox", { name: "前提工程の番号" }))[2] as HTMLInputElement;
		assert.equal(jp.value, "1,1");
		await screen.findByText(/番号だけを重複せず/);
		assert.equal(screen.queryByText(/without duplicates/), null);
		await user.clear(jp);
		await user.type(jp, "1、2");
		assert.equal(launches.length, 0);
		await user.click(screen.getByRole("button", { name: "タスクグラフを実行" }));
		assert.deepEqual(
			launches.map((v) => v[0][2].after),
			[[1, 2]],
		);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("keeps machine resources and dependencies fixed while editing the actual constraint", async () => {
	const page = await pageStandIns({ builtIns: ["things", "preferences"] }, context);
	try {
		const { user, screen } = page;
		const steps: PlanStep[] = ["portable", "project-exclusive-v1"].map((lane, i) => ({
			title: `Step ${i}`,
			requirements: "Verify sum",
			constraints: `[mm-lane:${lane}] Offline`,
			nonGoals: "Publishing",
			criteria: ["Report the result", "Keep the inputs"],
			after: i ? [1] : [],
		}));
		const launches: PlanStep[][][] = [];
		const call = (async (op: string, input: { steps: PlanStep[][] }) => {
			if (op === "goal.context") return {};
			assert.equal(op, "goal.start");
			launches.push(input.steps);
			return { phase: "starting" };
		}) as WorkspaceCall;
		function Editor() {
			const [, launch] = usePageSlot(activity);
			const [, review] = usePageSlot(state, "work-id");
			useEffect(() => {
				launch("-id");
				review({
					phase: "review",
					message: "Plan",
					ticket: "one",
					tasks: [{ project: "site", goal: "Test", create: false, steps }],
				});
			}, [launch, review]);
			return <Goal instance="work" project="site" call={call} ja={true} evidence={undefined} detach={() => {}} />;
		}
		page.render(<Editor />);
		await screen.findByText(/ローカルマシン（排他）/);
		const links = screen.getAllByRole("textbox", { name: "前提工程の番号" }) as HTMLInputElement[];
		assert.equal(links.length, 2);
		assert.ok(links.every((x) => x.disabled));
		const field = screen.getAllByRole("textbox", { name: "制約" })[1] as HTMLInputElement;
		assert.equal(field.value, "Offline");
		await user.type(field, " only");
		await user.click(screen.getByRole("button", { name: "タスクグラフを実行" }));
		assert.deepEqual(launches[0][0][1], { ...steps[1], constraints: "[mm-lane:project-exclusive-v1] Offline only" });
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("keeps a reviewed launch locked across remounts and checks a lost acknowledgement without replaying", async () => {
	const page = await pageStandIns({ builtIns: ["things", "preferences"] }, context);
	const ack = Promise.withResolvers<void>();
	try {
		const { user, screen } = page;
		let starts = 0;
		let reads = 0;
		const call = (async (op: string, input: { requestId: string }) => {
			if (op === "goal.context") return {};
			assert.equal(input.requestId, "receipt");
			if (op === "goal.start") {
				starts++;
				await ack.promise;
				throw Error("Acknowledgement lost");
			}
			assert.equal(op, "goal.status");
			reads++;
			return {
				phase: "complete",
				results: [{ project: "site", workflowId: "work", started: true, existing: false }],
			};
		}) as WorkspaceCall;
		function Scene({ visit }: { visit: number }) {
			const [id, launch] = usePageSlot(activity);
			const [, review] = usePageSlot(state, "studioreceipt");
			useEffect(() => {
				launch("receipt");
				review({
					phase: "review",
					message: "Plan",
					ticket: "review",
					tasks: [
						{
							project: "site",
							goal: "Fix site",
							create: false,
							steps: [
								{
									title: "Build",
									requirements: "Report",
									constraints: "Local",
									nonGoals: "Publishing",
									criteria: ["Offline", "Read only"],
									after: [],
								},
							],
						},
					],
				});
			}, [launch, review]);
			return (
				<>
					{id && <Tracker id={id} instance="studio" call={call} />}
					<Goal
						key={visit}
						instance="studio"
						project="site"
						call={call}
						ja={false}
						evidence={undefined}
						detach={() => {}}
					/>
				</>
			);
		}
		page.render(<Scene visit={1} />);
		await user.click(await screen.findByRole("button", { name: "Run Task Graph" }));
		page.render(<Scene visit={2} />);
		assert.ok(!screen.queryByRole("button", { name: "Run Task Graph" }));
		assert.equal(starts, 1);
		await screen.findByText("Starting…");
		await new Promise((resolve) => setTimeout(resolve, 650));
		assert.equal(reads, 0);
		ack.resolve();
		await screen.findByRole("button", { name: "Open Task Graph" }, { timeout: 4000 });
		assert.equal(starts, 1);
		assert.equal(reads, 1);
		assert.deepEqual(page.errors, []);
	} finally {
		ack.resolve();
		await page.close(context);
	}
});

it("keeps a failed note check recoverable when only surrounding whitespace changes", async () => {
	const page = await pageStandIns({ builtIns: ["things", "preferences"] }, context);
	let reads = 0;
	const call = (async (op: string) => {
		if (op === "goal.context") return { home: "Home", planner: "Home", autoStart: true };
		if (op === "knowledge.list") return { revision: "current" };
		assert.equal(op, "knowledge.preview");
		if (!reads++) throw Error("offline");
		return { memoryDigest: "digest", hints: [] };
	}) as WorkspaceCall;
	try {
		const { screen, user } = page;
		page.render(
			<Goal instance="studio" project="site" ja={false} call={call} evidence={undefined} detach={() => {}} />,
		);
		const field = await screen.findByRole("textbox");
		await user.type(field, "Invoice");
		await screen.findByRole("alert");
		await user.type(field, " ");
		await user.click(screen.getByRole("button", { name: "Reload" }));
		await screen.findByText("Planner · Home");
		await waitFor(() => assert.ok(!screen.getByRole("button", { name: "Plan and run" }).hasAttribute("disabled")), {
			timeout: 3000,
		});
		assert.equal(reads, 2);
		assert.equal((field as HTMLTextAreaElement).value, "Invoice ");
	} finally {
		await page.close(context);
	}
});

it("waits for project policy without promising manual review or changing a draft after an error", async () => {
	const page = await pageStandIns({ builtIns: ["things", "preferences"] }, context);
	const first = Promise.withResolvers<void>();
	const second = Promise.withResolvers<void>();
	let pending = first;
	let reads = 0;
	const call = (async (op: string) => {
		if (op === "goal.context") {
			reads++;
			await pending.promise;
			return { home: "Sol", planner: "Sol", autoStart: true, autoFollow: true };
		}
		if (op === "knowledge.list") return { revision: "current" };
		assert.equal(op, "knowledge.preview");
		return { memoryDigest: "digest", hints: [] };
	}) as WorkspaceCall;
	try {
		page.behavior.setViewport(PHONE);
		const { user, screen } = page;
		page.render(
			<Goal instance="studio" project="site" ja={false} call={call} evidence={undefined} detach={() => {}} />,
		);
		const field = await screen.findByRole("textbox");
		await user.type(field, "Invoice");
		const checkNeutral = () => {
			assert.ok(
				!screen.queryByText(/Review the plan before starting|Work starts automatically|Checking related notes/),
			);
			assert.ok(!screen.queryByRole("button", { name: /Plan and run|Generate Task Graph/ }));
			assert.ok(!screen.queryByRole("checkbox"));
		};
		checkNeutral();
		first.reject(Error("Offline"));
		await screen.findByRole("alert", {}, { timeout: 2000 });
		const beforeRetry = reads;
		pending = second;
		await user.type(field, " PDF");
		checkNeutral();
		assert.equal(reads, beforeRetry);
		await user.click(screen.getByRole("button", { name: "Reload" }));
		await screen.findByText("Checking project settings…");
		checkNeutral();
		second.resolve();
		await screen.findByRole("checkbox", { name: /Review Task Graph/ });
		await screen.findByText(/Work starts automatically/);
		await waitFor(() => assert.ok(!screen.getByRole("button", { name: "Plan and run" }).hasAttribute("disabled")), {
			timeout: 3000,
		});
		assert.equal((field as HTMLTextAreaElement).value, "Invoice PDF");
		assert.equal(reads, beforeRetry + 1);
		assert.deepEqual(page.errors, []);
	} finally {
		first.resolve();
		second.resolve();
		await page.close(context);
	}
});

it("names the projects with automatic local Git approval before sending and on each reviewed plan", async () => {
	const page = await pageStandIns({ builtIns: ["things", "preferences"] }, context);
	const localModes = [
		{ project: "blue", enabled: true, version: "a" },
		{ project: "red", enabled: false, version: "b" },
	];
	const call = (async (op: string) => {
		assert.equal(op, "goal.context");
		return { home: "Sol", planner: "Sol", autoStart: true, autoFollow: false };
	}) as WorkspaceCall;
	function Scene({ project, review = false }: { project: string; review?: boolean }) {
		const [, launch] = usePageSlot(activity);
		const [, result] = usePageSlot(state, "studio-id");
		useEffect(() => {
			if (!review) return;
			launch("-id");
			result({
				phase: "review",
				message: "Plan",
				ticket: "review",
				tasks: localModes.map(({ project }) => ({
					project,
					goal: "Review changes",
					create: false,
					steps: [
						{
							title: "Build",
							requirements: "Report",
							constraints: "Local",
							nonGoals: "Deploy",
							after: [],
							criteria: ["Offline", "Verified"],
						},
					],
				})),
			});
		}, [launch, result, review]);
		return (
			<Goal
				instance="studio"
				project={project}
				ja={false}
				call={call}
				localModes={localModes}
				evidence={undefined}
				detach={() => {}}
			/>
		);
	}
	const policies = () =>
		Array.from(document.querySelectorAll("[data-mm-goal=permissions]"), (el) => el.textContent || "");
	try {
		page.behavior.setViewport(PHONE);
		page.render(<Scene project="red" />);
		await page.screen.findByRole("button", { name: "Plan and run" });
		assert.match(policies()[0] ?? "", /require your approval/);
		assert.doesNotMatch(policies()[0], /blue/);
		page.render(<Scene project="" />);
		await page.screen.findByText("Planner can choose any project.", {}, { timeout: 3000 });
		assert.match(policies()[0] ?? "", /blue.*automatic.*QC.*No publishing/);
		assert.doesNotMatch(policies()[0], /\bred\b/);
		page.render(<Scene project="" review />);
		await page.screen.findByRole("button", { name: "Run Task Graph" });
		assert.equal(policies().length, 2);
		assert.match(policies()[0], /blue.*automatic.*QC.*No publishing/);
		assert.match(policies()[1], /require your approval/);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("returns to the available editor after reload without promising to restore a submitted goal", async () => {
	const page = await pageStandIns({ builtIns: ["things", "preferences"] }, context);
	const call = (async (op: string) => {
		assert.equal(op, "goal.context");
		return { home: "Sol", planner: "Sol", autoStart: true };
	}) as WorkspaceCall;
	function Scene() {
		const [, launch] = usePageSlot(activity);
		const [, result] = usePageSlot(state, "studio-id");
		useEffect(() => {
			launch("-id");
			result({ phase: "answer", message: "Which invoice?" });
		}, [launch, result]);
		return <Goal instance="studio" project="site" ja={false} call={call} evidence={undefined} detach={() => {}} />;
	}
	try {
		page.render(<Scene />);
		const { screen, user } = page;
		await screen.findByText("Which invoice?");
		assert.ok(!screen.queryByRole("button", { name: "Revise goal" }));
		await screen.findByText(/original text is unavailable/i);
		await user.click(screen.getByRole("button", { name: "Back to goal editor" }));
		assert.equal(((await screen.findByRole("textbox")) as HTMLTextAreaElement).value, "");
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});
