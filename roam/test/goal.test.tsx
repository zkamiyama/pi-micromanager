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
		await screen.findByText("Home / Planner · Home");
		await waitFor(() => assert.ok(!screen.getByRole("button", { name: "Plan and run" }).hasAttribute("disabled")), {
			timeout: 3000,
		});
		assert.equal(reads, 2);
		assert.equal((field as HTMLTextAreaElement).value, "Invoice ");
	} finally {
		await page.close(context);
	}
});
