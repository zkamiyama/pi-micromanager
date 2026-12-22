import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { PHONE } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useEffect } from "react";
import { Goal } from "../goal.tsx";
import { activity, state } from "../launch.tsx";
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
