// The owner dashboard stays in Roam's frame. Roam owns selection across plugin reloads,
// localization, overlays (including Back), transport and connection health.
import {
	Button,
	Card,
	Chip,
	Dropdown,
	EmptyState,
	Heading,
	KeyValue,
	Notice,
	Stack,
	Tabs,
} from "@earendil-works/elanor-react";
import {
	AddIcon,
	CallSplitIcon,
	ChoiceRow,
	ConfirmSheet,
	EditIcon,
	FolderIcon,
	PickRow,
	plugin,
	RowHeading,
	RowList,
	useHeld,
	useNarrowViewport,
	useAction as useNoticeAction,
	usePageSlot,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Activity } from "./activity.ts";
import styles from "./app.module.css";
import { integrationTarget } from "./approval-status.ts";
import { archiveLabel } from "./archive.tsx";
import { useWorkspaceTransfer } from "./chat-goal.tsx";
import { DagEditor } from "./dag.tsx";
import { exampleText } from "./demo-text.ts";
import { Dependencies } from "./dependencies.tsx";
import { goalPart } from "./draft-state.ts";
import { Goal } from "./goal.tsx";
import { criterion, requirements } from "./home-copy.ts";
import { Incidents } from "./incidents.tsx";
import { Inspector } from "./inspector.tsx";
import { Knowledge } from "./knowledge.tsx";
import type { Evidence } from "./knowledge-api.ts";
import { activity, attachment, destination, expectsEvidence, scope, selection, view } from "./launch.tsx";
import { useUiMessages } from "./messages.ts";
import { Narrator } from "./narrator.tsx";
import { listState, workSummary } from "./owner-state.ts";
import { Participants, useParticipants } from "./participants.tsx";
import { mmPlugin } from "./plugin.ts";
import { ReworkNote } from "./rework-note.tsx";
import { Roles } from "./roles.tsx";
import { spatialEnabled } from "./voice-config.ts";
import { VoiceAccess } from "./voice-contract.ts";
import type { Approval, Command, DashboardProps, Flow, Outcome, Snapshot, Step } from "./wire.ts";
import type { WorkspaceCall } from "./workspace-api.ts";

// The selection and acknowledgement survive reconnection. No task or decision data is persisted.

const receipt = plugin(mmPlugin.name).pageSlot<Outcome | undefined>("receipt", { initial: undefined });
const keyOf = (flow: Flow) => JSON.stringify([flow.project, flow.id]);

function Picker({
	label,
	options,
	selected,
	pick,
}: {
	label: string;
	options: { value: string; label: string }[];
	selected: string;
	pick: (value: string) => void;
}) {
	const popup = usePopup();
	return (
		<Dropdown.Root
			items={options}
			value={selected}
			open={popup.open}
			onOpenChange={popup.onOpenChange}
			onValueChange={(value) => {
				if (value !== null) pick(value);
			}}
		>
			<Dropdown.Trigger className={styles.picker}>
				<Dropdown.Prefix>{label}</Dropdown.Prefix>
				<Dropdown.Value />
				<Dropdown.Icon />
			</Dropdown.Trigger>
			<Dropdown.Portal>
				<Dropdown.Positioner>
					<Dropdown.Popup>
						<Dropdown.List>
							{options.map((item) => (
								<Dropdown.Item key={item.value} value={item.value}>
									<Dropdown.ItemText>{item.label}</Dropdown.ItemText>
									<Dropdown.ItemIndicator />
								</Dropdown.Item>
							))}
						</Dropdown.List>
					</Dropdown.Popup>
				</Dropdown.Positioner>
			</Dropdown.Portal>
		</Dropdown.Root>
	);
}

function Warning({ text }: { text: string }) {
	return (
		<Notice.Root semantic="warning" live>
			<Notice.Icon />
			<Notice.Title>{text}</Notice.Title>
		</Notice.Root>
	);
}

/** Never mount cached owner data when admission is lost. */
export function Dashboard({ status, snapshot, pending, send, call }: DashboardProps) {
	const { t } = useUiMessages();
	const unavailable = status === "denied" || status === "loading" || snapshot === null;
	return (
		<div className={styles.dashboard} data-mm-dashboard={status} lang={t("locale")}>
			<Stack gap="small" align="stretch" className={styles.frame}>
				{(snapshot?.mode !== "workspace" || unavailable || !call) && (
					<div className={styles.brand}>
						<CallSplitIcon />
						<strong>{t("appTitle")}</strong>
						{!unavailable && (
							<Chip.Root semantic={snapshot.mode === "demo" ? "warning" : "neutral"} variant="soft">
								<Chip.Label>{snapshot.mode === "demo" ? t("simulation") : t(snapshot.mode)}</Chip.Label>
							</Chip.Root>
						)}
					</div>
				)}
				{!unavailable && status === "ready" && call && snapshot.mode === "workspace" && snapshot.projects ? (
					<Desk
						key={snapshot.instance}
						snapshot={snapshot}
						projects={snapshot.projects}
						call={call}
						pending={pending}
						send={send}
						connected
					/>
				) : unavailable || !snapshot.flows.length ? (
					<EmptyState.Root role="status">
						<EmptyState.Body>
							<EmptyState.Copy>
								<EmptyState.Title level={2}>
									{status === "denied"
										? t("ownerOnly")
										: status === "loading"
											? t("connecting")
											: status === "offline" || !snapshot
												? t("offline")
												: t(snapshot?.truncated ? "partial" : "empty")}
								</EmptyState.Title>
								{status === "offline" && <EmptyState.Description>{t("reconnect")}</EmptyState.Description>}
								{status === "ready" && (
									<EmptyState.Description>
										{t(snapshot?.truncated ? "limited" : "first")}
									</EmptyState.Description>
								)}
							</EmptyState.Copy>
						</EmptyState.Body>
					</EmptyState.Root>
				) : (
					<>
						{status === "offline" && <Warning text={t("outdated")} />}
						{snapshot.truncated && <Warning text={t("limited")} />}
						<Workspace
							key={snapshot.instance}
							snapshot={snapshot}
							connected={status === "ready"}
							pending={pending}
							send={send}
						/>
					</>
				)}
			</Stack>
		</div>
	);
}

type Actions = Pick<DashboardProps, "pending" | "send" | "call"> & { connected: boolean };

// Translate only the built-in sample. Real workflow data, including a
// matching title in another project, always stays in its original language.
function localizedDemo(flow: Flow): Flow {
	if (flow.id !== "billing") return flow;
	return {
		...flow,
		title: exampleText(flow.title),
		steps: flow.steps.map((step) => ({
			...step,
			title: exampleText(step.title),
			...(step.description && { description: exampleText(step.description) }),
			...(step.brief && { brief: exampleText(step.brief) }),
		})),
	};
}

function Workspace({ snapshot, ...actions }: Actions & { snapshot: Snapshot }) {
	const { t } = useUiMessages();
	const [selected, choose] = usePageSlot(selection, snapshot.instance);
	const flows = snapshot.mode === "demo" && t("locale") === "ja" ? snapshot.flows.map(localizedDemo) : snapshot.flows;
	const selectedFlow = flows.find((flow) => keyOf(flow) === selected);
	const flow = selectedFlow ?? flows[0];
	const key = keyOf(flow);
	// Pin the initial choice before any new workflow can be prepended.
	useEffect(() => {
		if (!selected) choose(key);
	}, [selected, key, choose]);
	const projects = Array.from(new Set(flows.map((item) => item.project)));
	const group = flows.filter((item) => item.project === flow.project);
	if (selected && !selectedFlow)
		return (
			<Stack gap="medium" align="stretch">
				<Warning text={t("flowLost")} />
				{flows.map((item) => (
					<Button key={keyOf(item)} hierarchy="secondary" onClick={() => choose(keyOf(item))}>
						<bdi>
							{item.project} / {item.title} · {item.id}
						</bdi>
					</Button>
				))}
			</Stack>
		);
	return (
		<div className={styles.canvas} data-mm-audio-root="">
			<Workflow
				key={key}
				flow={flow}
				instance={snapshot.instance}
				demo={snapshot.mode === "demo"}
				{...actions}
				filters={
					<div className={styles.filters}>
						{projects.length > 1 ? (
							<Picker
								label={t("project")}
								selected={flow.project}
								options={projects.map((project) => ({ value: project, label: project }))}
								pick={(project) => {
									const first = flows.find((item) => item.project === project);
									if (first) choose(keyOf(first));
								}}
							/>
						) : (
							<Stack direction="row" gap="small" align="center">
								<FolderIcon />
								<bdi className={styles.copy}>{flow.project}</bdi>
							</Stack>
						)}
						{group.length > 1 && (
							<Picker
								label={t("workflow")}
								selected={key}
								pick={choose}
								options={group.map((item) => ({ value: keyOf(item), label: `${item.title} · ${item.id}` }))}
							/>
						)}
					</div>
				}
			/>
		</div>
	);
}

function Subject({ approval, step, goal }: { approval: Approval; step?: Step; goal: string }) {
	const { t } = useUiMessages();
	const target = integrationTarget(approval);
	const ja = t("locale") === "ja";
	// The workflow goal and step name are already visible above both reviews.
	const prefix = `${goal}\n${step?.title}\n`;
	const body = step?.description?.startsWith(prefix) ? step.description.slice(prefix.length) : step?.description;
	return (
		<Stack gap="small" align="stretch" className={styles.copy}>
			<strong>
				<bdi>{step?.title ?? approval.taskId}</bdi>
			</strong>
			<ReworkNote approval={approval} ja={ja} className={styles.description} />
			{body && (
				<div className={styles.description}>
					{requirements(
						body
							.split("\n")
							.map((line) => criterion(line, ja))
							.join("\n"),
						ja,
					)}
				</div>
			)}
			<KeyValue.Grid className={styles.details}>
				<KeyValue.Key>{t("task")}</KeyValue.Key>
				<KeyValue.Value>{approval.taskId}</KeyValue.Value>
				<KeyValue.Key>{t("action")}</KeyValue.Key>
				<KeyValue.Value>{approval.action}</KeyValue.Value>
				<KeyValue.Key>{t("run")}</KeyValue.Key>
				<KeyValue.Value>{approval.runId}</KeyValue.Value>
				<KeyValue.Key>{t("commit")}</KeyValue.Key>
				<KeyValue.Value>{approval.headSha === "pre-commit" ? t("beforeCommit") : approval.headSha}</KeyValue.Value>
				{target ? (
					<>
						<KeyValue.Key>{t("destination")}</KeyValue.Key>
						<KeyValue.Value>{target[0]}</KeyValue.Value>
						<KeyValue.Key>{t("worktree")}</KeyValue.Key>
						<KeyValue.Value>{target[1]}</KeyValue.Value>
						<KeyValue.Key>{t("baseline")}</KeyValue.Key>
						<KeyValue.Value>{target[2]}</KeyValue.Value>
						<KeyValue.Key>{t("branch")}</KeyValue.Key>
						<KeyValue.Value>{target[3]}</KeyValue.Value>
					</>
				) : (
					<>
						<KeyValue.Key>{t("target")}</KeyValue.Key>
						<KeyValue.Value>{approval.target}</KeyValue.Value>
					</>
				)}
				<KeyValue.Key>{t("request")}</KeyValue.Key>
				<KeyValue.Value>{approval.id}</KeyValue.Value>
			</KeyValue.Grid>
		</Stack>
	);
}

type Review = { command: Command; approval?: Approval; step?: Step };

const activityRead = ["latest"] as const;
const qcCount = (steps: readonly Step[]) => steps.filter((s) => s.qcEligible !== false).length;

function Workflow({
	filters,
	flow,
	instance,
	demo,
	call,
	pending,
	connected,
	send,
}: Actions & { filters: ReactNode; flow: Flow; instance: string; demo: boolean }) {
	const { t } = useUiMessages();
	const { id: workflowId, project, revision, generation, steps, approvals } = flow;
	const [review, ask] = useState<Review>();
	const [editorOpen, edit] = useState(false);
	const editing = editorOpen && !flow.archive;
	const [graphControls, attachControls] = useState<HTMLDivElement | null>(null);
	const [selection, select] = useState<string>();
	const chosen = steps.find((s) => s.id === selection);
	const ja = t("locale") === "ja";
	const passes = steps.filter((s) => s.qc?.verdict === "pass").length;
	const [outcome, report] = usePageSlot(receipt, JSON.stringify([instance, project, workflowId]));
	const { running } = workSummary(steps);
	const watch = connected && !demo && !editing && steps.some((s) => s.active !== undefined);
	const voiceHold = useHeld(VoiceAccess, spatialEnabled && connected && !demo && !editing ? {} : undefined, []);
	const voice = voiceHold.kind === "ready" ? voiceHold.held : undefined;
	const { overlap: issueVoice } = useNoticeAction(voice);
	const activityHold = useHeld(
		Activity,
		watch ? { instance, project, workflowId, revision, generation: generation ?? -1 } : undefined,
		activityRead,
	);
	const batch = watch && activityHold.kind === "ready" ? activityHold.held.data.latest : undefined;
	const holder = activityHold.kind === "ready" ? activityHold.held : undefined;
	const { overlap: readPage } = useNoticeAction(holder);
	const currentRows = batch?.rows;
	const roster = useParticipants(
		holder && batch ? JSON.stringify([instance, project, workflowId, revision, generation]) : undefined,
		async (query) => {
			if (!holder) throw Error("Disconnected");
			const result = await readPage((ctx) => holder.plain.participants(query, ctx));
			if (result.kind !== "done") throw Error("History unavailable");
			return result.value;
		},
	);

	const closeInspector = () => select(undefined);
	useEffect(() => {
		if (outcome !== "ok") return;
		const timeout = setTimeout(() => report(undefined), 4000);
		return () => clearTimeout(timeout);
	}, [outcome, report]);
	const submitting = useRef(false);
	const available = connected && !demo;

	const prompt = (action: Command["action"], approval?: Approval, step?: Step) => {
		report(undefined);
		const command = {
			instance,
			project,
			workflowId,
			revision,
			generation,
			action,
			...(approval ? { token: approval.token } : {}),
		};
		ask({ command, approval, step });
	};
	const current =
		review &&
		available &&
		review.command.revision === revision &&
		review.command.generation === generation &&
		(review.approval
			? approvals.some((a) => a.id === review.approval?.id && a.token === review.command.token)
			: review.command.action === "pause"
				? flow.canPause
				: flow.canResume);
	useEffect(() => {
		if (review && !current && !submitting.current) {
			ask(undefined);
			report("stale");
		}
	}, [review, current, report]);
	const confirm = async () => {
		if (!review || !current || pending || submitting.current) return;
		submitting.current = true;
		try {
			report(await send(review.command));
		} catch {
			report("unknown");
		} finally {
			submitting.current = false;
			ask(undefined);
		}
	};
	return (
		<>
			<div className={styles.overlay} data-mm-overlay="">
				{filters}
				<div className={styles.toolbar}>
					<div className={styles.title}>
						<Heading level={2} size={4} className={styles.copy}>
							{flow.title}
						</Heading>
						<div className={styles.progress}>
							<span title={workflowId}>{t("revision", revision)}</span>
							<span>{t("passedCount", passes, qcCount(steps))}</span>
							{running > 0 && <span>{t("runningCount", running)}</span>}
							{!demo && (
								<span className={styles.badge} data-state={flow.complete ? "completed" : flow.scheduling}>
									<span className={styles.dot} />
									{flow.archive
										? archiveLabel(flow.archive, ja)
										: flow.complete
											? t("status", "completed")
											: t(flow.scheduling === "running" ? "active" : flow.scheduling)}
								</span>
							)}
						</div>
					</div>
					<Stack direction="row" gap="small" align="center" wrap="wrap">
						{available && call && <Incidents {...{ call, instance, project, workflowId, ja }} />}
						{!demo && flow.canPause && (
							<Button
								hierarchy="tertiary"
								disabled={!available || pending}
								data-mm-action="pause"
								onClick={() => prompt("pause")}
							>
								{t("pause")}
							</Button>
						)}
						{!demo && flow.canResume && (
							<Button
								hierarchy="tertiary"
								disabled={!available || pending}
								data-mm-action="resume"
								onClick={() => prompt("resume")}
							>
								{t("resume")}
							</Button>
						)}
						{call && generation !== null && !editing && !flow.archive && (
							<Button
								hierarchy="tertiary"
								iconStart={<EditIcon />}
								data-mm-action="edit"
								onClick={() => {
									closeInspector();
									edit(true);
								}}
							>
								{ja ? "タスクグラフを編集" : "Edit Task Graph"}
							</Button>
						)}
						{spatialEnabled && available && !editing && (
							<Narrator
								voiceAddress={
									voice
										? async (name) => {
												const answer = await issueVoice((ctx) => voice.plain.address({ name }, ctx));
												if (answer.kind !== "done") throw Error("Voice access unavailable");
												return answer.value;
											}
										: undefined
								}
								key={JSON.stringify([instance, project, workflowId])}
								rows={batch?.speech ?? currentRows}
								noticeScope={JSON.stringify([project, workflowId])}
								pull={
									holder
										? async (query) => {
												const result = await readPage((ctx) => holder.plain.notices(query, ctx));
												if (result.kind !== "done") throw Error("Disconnected");
												return result.value;
											}
										: undefined
								}
								approvals={approvals}
								steps={steps}
								ja={ja}
							/>
						)}
						{watch && <Participants roster={roster} steps={steps} ja={ja} />}
						<div ref={attachControls} className={styles.graphControls} />
					</Stack>
				</div>
				<div className={styles.reviewBar}>
					{!editing && approvals.length > 0 && (
						<details
							key={JSON.stringify([instance, project, workflowId])}
							onKeyDown={(event) => {
								if (event.key === "Escape" && event.currentTarget.open && !review) {
									event.currentTarget.open = false;
									event.currentTarget.querySelector("summary")?.focus();
								}
							}}
						>
							<summary data-mm-action="requests">
								{t("approvals")} · {approvals.length}
							</summary>
							<Stack align="stretch" gap="medium" className={styles.requests}>
								{approvals.map((approval) => {
									const step = steps.find((s) => s.id === approval.taskId);
									const actionable =
										!demo &&
										step &&
										approval.token &&
										(approval.action === "git.commit" || integrationTarget(approval));
									return (
										<Card key={approval.id}>
											<Stack gap="medium" align="stretch">
												<Subject goal={flow.title} approval={approval} step={step} />
												{actionable ? (
													<Stack direction="row" gap="small" align="center" wrap="wrap">
														<Button
															disabled={!available || pending}
															data-mm-action="approve"
															onClick={() => prompt("approve", approval, step)}
														>
															{t("approve")}
														</Button>
														<Button
															hierarchy="tertiary"
															semantic="negative"
															disabled={!available || pending}
															data-mm-action="decline"
															onClick={() => prompt("decline", approval, step)}
														>
															{t("decline")}
														</Button>
													</Stack>
												) : (
													<div className={styles.caption}>{t("studioOnly")}</div>
												)}
											</Stack>
										</Card>
									);
								})}
							</Stack>
						</details>
					)}
					<div className={styles.feedback}>
						{pending ? (
							<output>{t("pending")}</output>
						) : outcome === "ok" ? (
							<output>{t("ok")}</output>
						) : (
							outcome && <Warning text={t(outcome)} />
						)}
					</div>
				</div>
			</div>
			{editing && call && (
				<DagEditor
					flow={flow}
					instance={instance}
					call={call}
					ja={t("locale") === "ja"}
					onClose={() => edit(false)}
				/>
			)}
			{!editing && (
				<>
					<Dependencies
						demo={demo}
						key={JSON.stringify([instance, project, workflowId])}
						controls={graphControls}
						activity={currentRows ?? []}
						participants={roster.data?.items ?? []}
						loading={watch && (currentRows === undefined || roster.data === undefined)}
						approvals={approvals}
						steps={steps}
						selected={chosen?.id}
						onOpen={(step) => {
							if (outcome === "ok") report(undefined);
							select(step.id);
						}}
					/>
					{chosen && (
						<Inspector
							activity={currentRows?.filter((r) => r.taskId === chosen.id && r.live)}
							key={chosen.id}
							step={chosen}
							flow={flow}
							instance={instance}
							call={available ? call : undefined}
							close={closeInspector}
						/>
					)}
				</>
			)}
			{review && current && (
				<ConfirmSheet
					act={t(review.command.action)}
					title={t(review.approval ? "confirm" : "confirmSchedule", t(review.command.action))}
					text={t(
						review.command.action === "pause"
							? "pauseHint"
							: review.command.action === "resume"
								? "resumeHint"
								: review.command.action === "decline"
									? "declineHint"
									: review.approval?.action === "git.commit"
										? "commitHint"
										: "integrateHint",
					)}
					danger={review.command.action === "decline"}
					onClose={() => ask(undefined)}
					onConfirm={confirm}
				>
					<Stack gap="small" align="stretch" className={styles.confirm}>
						<strong>
							<bdi>{flow.project}</bdi> / <bdi>{flow.title}</bdi>
						</strong>
						<div className={styles.caption}>
							<bdi>{workflowId}</bdi> · {t("revision", revision)}
						</div>
						{review.approval && <Subject goal={flow.title} approval={review.approval} step={review.step} />}
					</Stack>
				</ConfirmSheet>
			)}
		</>
	);
}

function Desk({
	snapshot,
	projects,
	call,
	...actions
}: Actions & { snapshot: Snapshot; projects: string[]; call: WorkspaceCall }) {
	const { t } = useUiMessages();
	const ja = t("locale") === "ja";
	const { instance, flows } = snapshot;
	const [tab, go] = usePageSlot(view);
	const [activeGoal] = usePageSlot(activity);
	const [selected, choose] = usePageSlot(selection, instance);
	const [id, setId] = usePageSlot(scope, instance);
	const current = flows.find((f) => keyOf(f) === selected);
	const project = id ?? current?.project ?? projects[0] ?? "";
	const [evidence, attach] = usePageSlot(attachment, instance);
	const [expected, expect] = usePageSlot(expectsEvidence, goalPart(instance, project));
	const transfer = useWorkspaceTransfer(instance, project, tab === "goal" && !activeGoal);
	// A Home card or chat transfer can navigate without invoking the tab picker.
	useEffect(() => {
		if (evidence && (tab !== "goal" || transfer || evidence.project !== project))
			attach((current) => (current === evidence ? undefined : current));
	}, [tab, transfer, project, evidence, attach]);
	const show = (f: Flow) => {
		choose(destination(f.project, f.id));
		setId(f.project);
		go("dag");
	};
	const open = (section: typeof tab) => {
		if (section !== "goal") attach(undefined);
		if (tab === "dag" && current && section !== "dag") setId(current.project);
		go(section);
	};
	const narrow = useNarrowViewport();
	const views = [
		["overview", ja ? "一覧" : narrow ? "All" : "Overview"],
		["dag", narrow ? (ja ? "グラフ" : "Graph") : ja ? "タスクグラフ" : "Task Graph"],
		["goal", narrow ? (ja ? "目標" : "Goal") : ja ? "新しい目標" : "New goal"],
		["models", ja ? "モデル" : "Models"],
		["memory", narrow ? (ja ? "記憶" : "Memory") : ja ? "記憶と検索" : "Memory & search"],
	] as const;
	const listing = listState(flows.length, snapshot.truncated);
	const summaries = flows.map((f) => workSummary(f.steps));
	const approvals = flows.reduce((total, f) => total + f.approvals.length, 0);
	const running = summaries.filter((s) => s.running > 0).length;
	const held = summaries.filter((s) => s.attention).length;
	const needsInput = ja ? "要対応" : "Needs input";
	function description(f: Flow, summary: ReturnType<typeof workSummary>) {
		return [
			f.project,
			f.approvals.length && (ja ? "承認待ち " : "Approvals ") + f.approvals.length,
			summary.attention && needsInput,
			summary.running && t("runningCount", summary.running),
			f.complete ? t("status", "completed") : t(f.scheduling === "running" ? "active" : f.scheduling),
		]
			.filter(Boolean)
			.join(" · ");
	}
	function receive(data: Evidence) {
		if (data.project !== project) return;
		setId(project);
		expect(true);
		attach(data);
		go("goal");
	}
	return (
		<>
			<div className={styles.bar}>
				<div className={styles.brand}>
					<CallSplitIcon />
					<strong>{t("appTitle")}</strong>
				</div>
				<Tabs.Root
					value={tab}
					onValueChange={(key) => {
						const match = views.find(([k]) => k === key);
						if (match) open(match[0]);
					}}
					className={styles.navigation}
				>
					<Tabs.List aria-label={t("appTitle")}>
						{views.map(([key, label]) => (
							<Tabs.Tab key={key} data-mm-view={key} value={key}>
								{key === "goal" && <AddIcon />}
								{label}
							</Tabs.Tab>
						))}
						<Tabs.Indicator />
					</Tabs.List>
				</Tabs.Root>
			</div>
			{snapshot.truncated && <Warning text={t("limited")} />}
			{tab === "overview" && (listing === "listed" || listing === "partial") && (
				<div className={styles.content}>
					<RowHeading>
						{listing === "partial"
							? ja
								? "表示中のワークフロー"
								: "Visible workflows"
							: ja
								? "ワークフロー"
								: "Workflows"}{" "}
						· {flows.length}
					</RowHeading>
					<output className={styles.caption} aria-atomic="true">
						{ja ? "承認待ち" : "Awaiting approval"} {approvals} · {needsInput} {held} ·{" "}
						{ja ? "実行中" : "Running"} {running}
					</output>
					<RowList>
						{flows.map((f, i) => (
							<ChoiceRow
								key={keyOf(f)}
								data={{ "data-mm-flow": f.id }}
								Icon={CallSplitIcon}
								name={f.title}
								description={description(f, summaries[i])}
								end={
									<span className={styles.caption}>
										QC {f.steps.filter((s) => s.qc?.verdict === "pass").length}/{qcCount(f.steps)}
									</span>
								}
								onChoose={() => show(f)}
							/>
						))}
					</RowList>
				</div>
			)}
			{(tab === "overview" || tab === "dag") && flows.length === 0 && (
				<Stack gap="small" align="start">
					<Heading level={2} size={4}>
						{t(snapshot.truncated ? "partial" : "empty")}
					</Heading>
					{listing === "empty" && (
						<Button data-mm-empty="goal" onClick={() => go("goal")}>
							{ja ? "最初の目標を作る" : "Create a goal"}
						</Button>
					)}
				</Stack>
			)}
			{tab === "dag" && flows.length > 0 && <Workspace snapshot={snapshot} call={call} {...actions} />}
			{tab !== "dag" && tab !== "overview" && (
				<div className={styles.content}>
					{(tab !== "goal" || !activeGoal) && (
						<div data-mm-scope={project}>
							<RowList>
								<PickRow
									label={t("project")}
									value={project}
									onPick={(p) => {
										attach(undefined);
										setId(p);
									}}
									options={[
										{
											value: "",
											label:
												tab === "models"
													? ja
														? "ワークスペースの既定値"
														: "Workspace defaults"
													: ja
														? "全案件"
														: "All projects",
										},
										...projects.map((p) => ({ value: p, label: p })),
									]}
								/>
							</RowList>
						</div>
					)}
					{project && !projects.includes(project) && !(tab === "goal" && activeGoal) ? (
						<Warning text={t("flowLost")} />
					) : tab === "models" ? (
						<Roles key={project} project={project} call={call} instance={instance} ja={ja} />
					) : tab === "memory" ? (
						<Knowledge
							key={project}
							instance={instance}
							project={project}
							projects={projects}
							call={call}
							ja={ja}
							onAttach={receive}
						/>
					) : (
						<Goal
							localModes={snapshot.localModes}
							replyTo={transfer?.replyTo}
							surface={transfer && !transfer.replyTo ? "sheet" : "workspace"}
							key={JSON.stringify([project, transfer])}
							project={project}
							instance={instance}
							call={call}
							ja={ja}
							evidence={transfer || evidence?.project !== project ? undefined : evidence}
							expectsEvidence={!transfer && expected}
							detach={() => {
								if (transfer) return;
								expect(false);
								attach(undefined);
							}}
						/>
					)}
				</div>
			)}
		</>
	);
}
