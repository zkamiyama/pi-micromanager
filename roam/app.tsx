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
} from "@earendil-works/elanor-react";
import {
	ConfirmSheet,
	FolderIcon,
	LayersIcon,
	plugin,
	useMessages,
	usePageSlot,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import styles from "./app.module.css";
import { DagEditor } from "./dag.tsx";
import { Dependencies } from "./dependencies.tsx";
import { Goal } from "./goal.tsx";
import { Knowledge } from "./knowledge.tsx";
import type { Evidence } from "./knowledge-api.ts";
import { activity, destination, selection, view } from "./launch.tsx";
import { messages } from "./messages.ts";
import { mmPlugin } from "./plugin.ts";
import { Roles } from "./roles.tsx";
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
		<Notice.Root semantic="warning">
			<Notice.Icon />
			<Notice.Title>{text}</Notice.Title>
		</Notice.Root>
	);
}

/** Never mount cached owner data when admission is lost. */
export function Dashboard({ status, snapshot, pending, send, call }: DashboardProps) {
	const { t } = useMessages(messages);
	const unavailable = status === "denied" || status === "loading" || snapshot === null;
	return (
		<div className={styles.dashboard} data-mm-dashboard={status}>
			<Stack gap="large" align="stretch">
				<Stack direction="row" align="center" gap="auto" wrap="wrap">
					<Stack direction="row" gap="small" align="center">
						<LayersIcon />
						<Heading level={1} size={3}>
							{t("appTitle")}
						</Heading>
					</Stack>
					{!unavailable && (
						<Chip.Root semantic={snapshot.mode === "demo" ? "warning" : "neutral"} variant="soft">
							<Chip.Label>{snapshot.mode === "demo" ? t("simulation") : t(snapshot.mode)}</Chip.Label>
						</Chip.Root>
					)}
				</Stack>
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

function Workspace({ snapshot, ...actions }: Actions & { snapshot: Snapshot }) {
	const { t } = useMessages(messages);
	const [selected, choose] = usePageSlot(selection, snapshot.instance);
	const { flows } = snapshot;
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
		<>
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
			<Workflow key={key} flow={flow} instance={snapshot.instance} demo={snapshot.mode === "demo"} {...actions} />
		</>
	);
}

function integrationTarget(approval: Approval): string[] | undefined {
	if (approval.action !== "git.integrate") return;
	try {
		const parts = JSON.parse(approval.target);
		if (Array.isArray(parts) && parts.length === 4 && parts.every((x) => typeof x === "string" && x)) return parts;
	} catch {
		// The raw subject stays readable, and a decision requires Studio.
	}
}

function Subject({ approval, step }: { approval: Approval; step?: Step }) {
	const { t } = useMessages(messages);
	const target = integrationTarget(approval);
	return (
		<Stack gap="small" align="stretch" className={styles.copy}>
			<strong>
				<bdi>{step?.title ?? approval.taskId}</bdi>
			</strong>
			{step?.description && <div className={styles.description}>{step.description}</div>}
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

function Workflow({
	flow,
	instance,
	demo,
	call,
	pending,
	connected,
	send,
}: Actions & { flow: Flow; instance: string; demo: boolean }) {
	const { t } = useMessages(messages);
	const { id: workflowId, project, revision, generation, steps, approvals } = flow;
	const [review, ask] = useState<Review>();
	const [editing, edit] = useState(false);
	const [outcome, report] = usePageSlot(receipt, JSON.stringify([instance, project, workflowId]));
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
			<Stack align="stretch" gap="small">
				<Heading level={2} size={2} className={styles.copy}>
					{flow.title}
				</Heading>
				<Stack direction="row" gap="auto" wrap="wrap" align="center">
					<div className={styles.caption}>
						<bdi className={styles.copy}>{workflowId}</bdi> · {t("revision", revision)}
					</div>
					{!demo && (
						<Stack direction="row" gap="small" align="center" wrap="wrap">
							<Chip.Root semantic={flow.scheduling === "paused" ? "warning" : "neutral"}>
								<Chip.Label>{t(flow.scheduling === "running" ? "active" : flow.scheduling)}</Chip.Label>
							</Chip.Root>
							{flow.canPause && (
								<Button
									hierarchy="secondary"
									disabled={!available || pending}
									data-mm-action="pause"
									onClick={() => prompt("pause")}
								>
									{t("pause")}
								</Button>
							)}
							{flow.canResume && (
								<Button
									disabled={!available || pending}
									data-mm-action="resume"
									onClick={() => prompt("resume")}
								>
									{t("resume")}
								</Button>
							)}
						</Stack>
					)}
				</Stack>
				{pending ? (
					<output>{t("pending")}</output>
				) : outcome === "ok" ? (
					<output>{t("ok")}</output>
				) : (
					outcome && <Warning text={t(outcome)} />
				)}
			</Stack>
			{call && generation !== null && !editing && (
				<Button hierarchy="secondary" data-mm-action="edit" onClick={() => edit(true)}>
					{t("locale") === "ja" ? "DAG を編集" : "Edit DAG"}
				</Button>
			)}
			{editing && call && (
				<DagEditor
					flow={flow}
					instance={instance}
					call={call}
					ja={t("locale") === "ja"}
					onClose={() => edit(false)}
				/>
			)}
			<div className={styles.panes}>
				{approvals.length > 0 && (
					<Stack align="stretch" gap="medium" className={styles.requests}>
						<Heading level={3} size={4}>
							{t("approvals")} · {approvals.length}
						</Heading>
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
										<Subject approval={approval} step={step} />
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
													hierarchy="secondary"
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
				)}
				<Dependencies steps={steps} />
			</div>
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
						{review.approval && <Subject approval={review.approval} step={review.step} />}
					</Stack>
				</ConfirmSheet>
			)}
		</>
	);
}

const scope = plugin(mmPlugin.name).pageSlot<string | undefined>("project", { initial: undefined });
const attachment = plugin(mmPlugin.name).pageSlot<
	{ project: string; query: string; count: number; evidenceDigest: string; routing: string } | undefined
>("evidence", { initial: undefined });
function Desk({
	snapshot,
	projects,
	call,
	...actions
}: Actions & { snapshot: Snapshot; projects: string[]; call: WorkspaceCall }) {
	const { t } = useMessages(messages);
	const ja = t("locale") === "ja";
	const { instance, flows } = snapshot;
	const [tab, go] = usePageSlot(view);
	const [activeGoal] = usePageSlot(activity);
	const [selected, choose] = usePageSlot(selection, instance);
	const [id, setId] = usePageSlot(scope, instance);
	const current = flows.find((f) => keyOf(f) === selected);
	const project = id ?? current?.project ?? projects[0] ?? "";
	const [evidence, attach] = usePageSlot(attachment, instance);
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
	const views = [
		["overview", ja ? "全案件" : "Overview"],
		["dag", "DAG"],
		["goal", ja ? "新しい目標" : "New goal"],
		["models", ja ? "モデル" : "Models"],
		["memory", ja ? "記憶と検索" : "Memory & search"],
	] as const;
	const approvals = flows.reduce((total, f) => total + f.approvals.length, 0);
	const running = flows.filter((f) => f.steps.some((s) => s.status === "running")).length;
	const held = flows.filter((f) => f.steps.some((s) => ["waiting", "held", "needs_human"].includes(s.status))).length;
	function receive(data: Evidence) {
		attach(data);
		go("goal");
	}
	return (
		<>
			<Stack direction="row" gap="small" wrap="wrap">
				{views.map(([key, label]) => (
					<Button
						key={key}
						data-mm-view={key}
						aria-pressed={tab === key}
						hierarchy={tab === key ? "primary" : "secondary"}
						onClick={() => open(key)}
					>
						{label}
					</Button>
				))}
			</Stack>
			{snapshot.truncated && <Warning text={t("limited")} />}
			{tab === "overview" && (
				<>
					<Heading level={2} size={4}>
						{ja ? "ワークフロー" : "Workflows"} · {flows.length}
					</Heading>
					<div className={styles.caption}>
						{ja ? "承認待ち" : "Approvals"} {approvals}　{ja ? "確認が必要" : "Needs input"} {held}　
						{ja ? "実行中" : "Running"} {running}
					</div>
					{flows.map((f) => (
						<Button key={keyOf(f)} hierarchy="secondary" data-mm-flow={f.id} onClick={() => show(f)}>
							<span className={styles.summary}>
								<bdi>
									{f.project} · {f.title}
								</bdi>
								<span className={styles.caption}>
									{f.approvals.length ? `${ja ? "承認待ち" : "Approvals"} ${f.approvals.length} · ` : ""}
									{t(f.scheduling === "running" ? "active" : f.scheduling)} · QC{" "}
									{f.steps.filter((s) => s.qc?.verdict === "pass").length}/{f.steps.length}
								</span>
							</span>
						</Button>
					))}
				</>
			)}
			{(tab === "overview" || tab === "dag") && flows.length === 0 && (
				<Stack gap="small" align="start">
					<Heading level={2} size={4}>
						{t(snapshot.truncated ? "partial" : "empty")}
					</Heading>
					<Button data-mm-empty="goal" onClick={() => go("goal")}>
						{ja ? "最初の目標を作る" : "Create a goal"}
					</Button>
				</Stack>
			)}
			{tab === "dag" && flows.length > 0 && <Workspace snapshot={snapshot} call={call} {...actions} />}
			{tab !== "dag" && tab !== "overview" && (
				<>
					{(tab !== "goal" || !activeGoal) && (
						<div data-mm-scope={project}>
							<Picker
								label={t("project")}
								selected={project}
								pick={(p) => {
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
							key={project}
							project={project}
							instance={instance}
							call={call}
							ja={ja}
							evidence={evidence}
							detach={() => attach(undefined)}
						/>
					)}
				</>
			)}
		</>
	);
}
