// The inspector, original chat, notifications and Inbox share one decision.
// A page slot serializes the send, never the owner's choice or confirmation.
import { Button, Stack } from "@earendil-works/elanor-react";
import { ConfirmSheet, plugin, RowNote, slotOf, useHost, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import styles from "./chat-cards.module.css";
import type { HomeCards } from "./home-api.ts";
import { criterion, requirements } from "./home-copy.ts";
import type { NodeInfo, NodeScope } from "./node-api.ts";
import { mmPlugin } from "./plugin.ts";
import { type Plan, type Request, readablePlan, reviewed, samePlan, sameRequest } from "./rebuild.ts";
import type { Step } from "./wire.ts";
import type { WorkspaceCall } from "./workspace-api.ts";

type Shared = { instance: string; call: WorkspaceCall; ja: boolean };
type Source = { card: Request; step: Step };
type Status = "checking" | "sending" | "resumed" | "notStarted" | "resumeUnknown" | "declined" | "unconfirmed";
const attempts = plugin(mmPlugin.name).pageSlot<Status | undefined>("supervisor-review", { initial: undefined });

function Unavailable({ ja }: { ja: boolean }) {
	return (
		<RowNote>
			{ja
				? "提案の全容または現在の状態を確認できません。最新の工程を確認してください。"
				: "The full proposal or current state could not be verified. Check the latest step."}
		</RowNote>
	);
}

// Remounted on every new Home stamp. A superseded read must never open a review.
export function ChatProposal({ frame, card, step, call, ja, instance }: Shared & Source & { frame: HomeCards }) {
	const { project, workflowId, revision, generation } = frame;
	const { taskId } = card;
	const scope = useMemo(
		() => ({ project, workflowId, revision, generation, taskId }),
		[project, workflowId, revision, generation, taskId],
	);
	const [info, show] = useState<NodeInfo | null>();
	useEffect(() => {
		let gone = false;
		void call("node.info", scope)
			.then((info) => {
				if (!gone) show(info);
			})
			.catch(() => {
				if (!gone) show(null);
			});
		return () => {
			gone = true;
		};
	}, [call, scope]);
	if (info === undefined) return <output>{ja ? "提案を確認中…" : "Checking proposal…"}</output>;
	if (!info?.rebuild || !reviewed(info, step, card)) return <Unavailable ja={ja} />;
	const plan = info.rebuild;
	return (
		<Proposal
			key={JSON.stringify(plan)}
			instance={instance}
			scope={scope}
			plan={plan}
			call={call}
			ja={ja}
			title={step.title}
			source={{ card, step }}
		/>
	);
}

function Details({ plan, ja, source }: { plan: Plan; ja: boolean; source: Source | undefined }) {
	return (
		<Stack>
			<div>{plan.direction}</div>
			<strong>{ja ? "読み取り専用の調査" : "Read-only investigations"}</strong>
			<ol>
				{plan.investigations.map((title, i) => (
					<li key={title + String(i)}>{title}</li>
				))}
			</ol>
			<div>
				{ja ? "次の実装担当" : "Next writer"} · <bdi>{plan.profile}</bdi>
			</div>
			{source && (
				<details>
					<summary>
						{ja ? "元の要件と合格条件" : "Original requirements and criteria"}
						{source.card.requirements?.includes("[withheld]") &&
							(ja ? "（要件の一部は非表示）" : " (some requirements withheld)")}
					</summary>
					{!source.card.requirements?.includes("[withheld]") && (
						<div>{requirements(source.card.requirements, ja)}</div>
					)}
					<ul>
						{source.card.criteria?.map((s, i) => (
							<li key={s + String(i)}>{criterion(s, ja)}</li>
						))}
					</ul>
				</details>
			)}
			<div>
				{ja
					? "承認すると調査と結果の統合を追加し、このタスクグラフを自動で再開します。ほかの実行可能な工程も始まります。調査後の実装と独立 QC は残りの試行枠内で行います。却下すると停止したままです。"
					: "Approval adds the investigations and a synthesis, then resumes this graph. Other eligible steps may also start. Retry and independent QC still use the remaining budget. Declining keeps scheduling paused."}
			</div>
		</Stack>
	);
}

export function Proposal({
	scope,
	call,
	ja,
	instance,
	plan,
	title,
	source,
}: Shared & {
	scope: NodeScope;
	plan: Plan;
	title: string;
	source?: Source;
}) {
	const { project, workflowId, taskId, revision, generation } = scope;
	const part = JSON.stringify([instance, project, workflowId, taskId, revision, generation]);
	const [status] = usePageSlot(attempts, part);
	const host = useHost();
	const [confirmingDecline, confirmDecline] = useState(false);
	const [stale, invalidate] = useState(false);
	const current = useRef(false);
	useLayoutEffect(() => {
		current.current = true;
		return () => {
			current.current = false;
		};
	}, []);
	if (!readablePlan(plan) || stale || !title || title.includes("[withheld]")) return <Unavailable ja={ja} />;
	const approve = ja ? "承認して再開" : "Approve and resume";
	const decline = ja ? "却下して停止を維持" : "Decline and stay paused";
	const messages = {
		checking: ja ? "提案を再確認中…" : "Rechecking proposal…",
		sending: ja ? "送信中…" : "Sending…",
		resumed: ja ? "承認して再開しました。" : "Approved and resumed.",
		notStarted: ja
			? "承認済みです。再開できませんでした。タスクグラフを確認してください。"
			: "Approved, but not resumed. Check the current graph.",
		resumeUnknown: ja
			? "承認済みです。再開結果は未確認です。タスクグラフを確認してください。"
			: "Approved. Resume unconfirmed. Check the graph before retrying.",
		declined: ja ? "却下しました。実行は一時停止中です。" : "Declined. Scheduling remains paused.",
		unconfirmed: ja
			? "結果を確認できません。再送せず、最新のタスクグラフを確認してください。"
			: "Unconfirmed. Check the current graph before retrying.",
	};
	// The visible card is the approval review. Only declining needs a second step.
	async function decide(choice: boolean) {
		const attempt = slotOf(host, attempts, part);
		if (!current.current || attempt.read() || !attempt.set("checking")) return;
		confirmDecline(false);
		try {
			if (source && !sameRequest(await call("home.cards", { project, workflowId }), scope, source.card))
				throw Error("Changed request");
			const fresh = await call("node.info", scope);
			if (
				!current.current ||
				!samePlan(plan, fresh.rebuild) ||
				(source && !reviewed(fresh, source.step, source.card))
			)
				throw Error("Changed proposal");
		} catch {
			attempt.remove();
			invalidate(true);
			return;
		}
		if (!attempt.set("sending")) return;
		try {
			if (choice) {
				const receipt = await call("node.approveAndResume", scope);
				if (receipt.approved !== true) throw Error("Unexpected response");
				attempt.set(
					receipt.resume === "ok"
						? "resumed"
						: receipt.resume === "denied" || receipt.resume === "stale"
							? "notStarted"
							: "resumeUnknown",
				);
			} else {
				const receipt = await call("node.rebuild", { ...scope, approve: false });
				if (receipt.approved !== false) throw Error("Unexpected response");
				attempt.set("declined");
			}
		} catch {
			attempt.set("unconfirmed");
		}
	}
	return (
		<div className={styles.content} data-mm-home="proposal">
			<strong>
				{ja ? "Supervisor の提案" : "Supervisor proposal"} · {project} / {taskId}
			</strong>
			{source && (
				<span className={styles.meta}>
					{ja ? "実装試行" : "Attempts"} {source.step.attempts} · QC {source.step.qcRounds}
					{source.step.qcBudget !== undefined && ` / ${source.step.qcBudget}`}
				</span>
			)}
			<Details plan={plan} ja={ja} source={source} />
			{status ? (
				<output>{messages[status]}</output>
			) : (
				<div className={styles.actions}>
					<Button type="button" data-mm-rebuild="approve" onClick={() => void decide(true)}>
						{approve}
					</Button>
					<Button
						type="button"
						hierarchy="secondary"
						data-mm-rebuild="decline"
						onClick={() => confirmDecline(true)}
					>
						{decline}
					</Button>
				</div>
			)}
			{!status && confirmingDecline && (
				<ConfirmSheet
					title={decline}
					act={decline}
					danger
					text={`${project} · ${taskId} · ${title}`}
					onClose={() => confirmDecline(false)}
					onConfirm={() => decide(false)}
				>
					<div className={styles.content}>
						<small>
							{workflowId} · rev {revision} · gen {generation}
						</small>
						<Details plan={plan} ja={ja} source={source} />
					</div>
				</ConfirmSheet>
			)}
		</div>
	);
}
