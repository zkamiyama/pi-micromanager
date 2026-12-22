// One page-level sheet outlives the chat button that opened it. Roam can recycle
// a transcript row or move a control into its phone overflow menu at any time.
import { Button, IconButton, Stack, Tooltip } from "@earendil-works/elanor-react";
import { nullable, str } from "@earendil-works/pi-roam/v1";
import {
	CallSplitIcon,
	type Command,
	PickRow,
	plugin,
	RowList,
	SheetFrame,
	useCommand,
	useMe,
	usePageSlot,
	useScreenId,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { commandsAt, useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import type { AnswerFootProps, ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Goal } from "./goal.tsx";
import { useDashboard } from "./hook.ts";
import styles from "./launch.module.css";
import {
	activity,
	attachment,
	destination,
	handoff,
	openWorkspace,
	originKey,
	scope,
	selection,
	submitted,
	Tracker,
	type Transfer,
	transferred,
	view,
} from "./launch.tsx";
import { messages, useUiMessages } from "./messages.ts";
import { mmPlugin } from "./plugin.ts";
import type { Origin } from "./return-link.ts";
import type { Snapshot } from "./wire.ts";
import type { WorkspaceCall } from "./workspace-api.ts";

const projectChoice = plugin(mmPlugin.name).pageSlot<string | null>("chat-project", {
	initial: null,
	stored: { version: 1, schema: nullable(str({ max: 128 })) },
});
function useChatProject(instance: string, origin?: Origin) {
	return usePageSlot(projectChoice, JSON.stringify([instance, originKey(origin)]));
}

const quick = plugin(mmPlugin.name).pageSlot<boolean>("chat-goal", { initial: false });

const address = plugin(mmPlugin.name).pageSlot<Origin | undefined>("goal-origin", { initial: undefined });
export function originOf(where: ComposerButtonProps["where"]): Origin {
	return { workspace: where.workspace, session: where.session ?? "", conversation: where.conversation ?? "" };
}

// A footer has no address. Its pane's own composer can open the sheet.
// Never use an ancestor's handler or pick between two composers in one pane.
const FromAnswer: Command<string> = {
	id: mmPlugin.id("goal-from-answer"),
	title: messages.message("appTitle"),
	args: str(),
};
const AnswerPane: Command = { id: mmPlugin.id("goal-answer-pane"), title: messages.message("appTitle") };

function useOpenGoal() {
	const [, setOrigin] = usePageSlot(address);
	const [, share] = usePageSlot(handoff);
	const [, request] = usePageSlot(quick);
	const me = useMe();
	if (me?.kind !== "person" || !me.owner) return undefined;
	return (answer: string, source?: Origin) => {
		setOrigin(source);
		share(answer ? { origin: originKey(source), text: answer } : undefined);
		request(true);
	};
}

// Always mounted in the "below" slot. Phone controls move into an overflow menu.
export function ReturnSource({ where }: ComposerButtonProps) {
	const open = useOpenGoal();
	useCommand(FromAnswer, open ? (answer) => open(answer, originOf(where)) : undefined);
	return open && where.session && where.conversation ? (
		<InlineOrder key={JSON.stringify(originOf(where))} origin={originOf(where)} />
	) : null;
}

export function LocalToggle({ project, changed }: { project?: string; changed?: () => void }) {
	const { snapshot, call } = useDashboard();
	const { t } = useUiMessages();
	const ja = t("locale") === "ja";
	const modes = snapshot?.localModes;
	const current = project ? modes?.find((m) => m.project === project) : modes?.length === 1 ? modes[0] : undefined;
	const [ack, confirm] = useState<{ before: string; enabled: boolean; version: string }>();
	const mode =
		current && ack && ack.before === current.version
			? { ...current, enabled: ack.enabled, version: ack.version }
			: current;
	const [saving, save] = useState(false);
	const [error, fail] = useState(false);
	if (!mode || !call || snapshot?.truncated) return null;
	const label = ja
		? "新しいグラフのコミットと統合を自動承認。QCは必須。外部公開なし。"
		: "Auto-approve local commits and integration for new graphs. QC required. No publishing.";
	return (
		<span className={styles.mode}>
			<button
				type="button"
				role="switch"
				aria-checked={mode.enabled}
				aria-label={`YOLO · ${mode.project}. ${label}`}
				title={label}
				data-mm-yolo={mode.project}
				disabled={saving}
				onClick={async () => {
					save(true);
					fail(false);
					try {
						const result = await call("goal.yolo", { ...mode, enabled: !mode.enabled });
						if (current) confirm({ before: current.version, enabled: result.enabled, version: result.version });
						changed?.();
					} catch {
						fail(true);
					} finally {
						save(false);
					}
				}}
			>
				<span aria-hidden="true" />
				YOLO · <bdi>{mode.project}</bdi>
			</button>
			{error && <small role="alert">{ja ? "設定を確認してください" : "Check current settings"}</small>}
		</span>
	);
}

function InlineOrder({ origin }: { origin: Origin }) {
	const [active, setActive] = useState(false);
	const { t } = useUiMessages();
	const ja = t("locale") === "ja";
	const [id] = usePageSlot(activity);
	if (!active)
		return (
			<>
				<Button
					density="compact"
					hierarchy="tertiary"
					data-mm-chat="dag"
					disabled={!!id}
					onClick={() => setActive(true)}
				>
					DAG
				</Button>
				<LocalToggle />
			</>
		);
	return (
		<div className={styles.order} data-mm-order="composer">
			<Button density="compact" hierarchy="tertiary" data-mm-order="back" onClick={() => setActive(false)}>
				{ja ? "← チャット" : "← Chat"}
			</Button>
			<OrderFields origin={origin} ja={ja} close={() => setActive(false)} />
		</div>
	);
}
function OrderFields({ origin, ja, close }: { origin: Origin; ja: boolean; close: () => void }) {
	const { snapshot, call, status } = useDashboard();
	const projects = snapshot?.projects ?? [];
	const [choice, pick] = useChatProject(snapshot?.instance ?? "", origin);
	const [refresh, reload] = useState(0);
	const project = choice ?? (projects.length === 1 ? projects[0] : "");
	if (!snapshot || !call || snapshot.mode !== "workspace" || !projects.length)
		return (
			<output>
				{status === "loading"
					? "…"
					: ja
						? "Studio の接続とプロジェクトを確認してください。"
						: "Check the Studio connection and projects."}
			</output>
		);
	return (
		<>
			<RowList>
				<PickRow
					data={{ "data-mm-order": "project" }}
					label={ja ? "発注先" : "DAG project"}
					options={projects.map((value) => ({ value, label: value }))}
					value={project ?? ""}
					onPick={pick}
				/>
			</RowList>
			{project && projects.includes(project) && (
				<LocalToggle project={project} changed={() => reload((n) => n + 1)} />
			)}
			{project && projects.includes(project) ? (
				<Goal
					key={JSON.stringify([snapshot.instance, project, refresh])}
					instance={snapshot.instance}
					call={call}
					project={project}
					ja={ja}
					surface="inline"
					evidence={undefined}
					detach={() => {}}
					replyTo={origin}
					onSubmitted={close}
				/>
			) : (
				<output>{ja ? "プロジェクトを選択してください。" : "Select a project."}</output>
			)}
		</>
	);
}

export function ComposerGoal({ where }: ComposerButtonProps) {
	return <NewGoal source={originOf(where)} />;
}

export function NewGoal({ answer = "", source }: { answer?: string; source?: Origin }) {
	const { t } = useUiMessages();
	const ja = t("locale") === "ja";
	const open = useOpenGoal();
	useCommand(AnswerPane, open && answer ? () => undefined : undefined);
	if (!open) return null;
	const label = answer ? (ja ? "この回答を目標にする" : "Use answer as goal") : ja ? "新しい目標" : "New goal";
	return (
		<Tooltip.Root>
			<Tooltip.Trigger
				render={
					<IconButton
						type="button"
						aria-label={label}
						aria-haspopup="dialog"
						hierarchy="tertiary"
						density={answer ? "compact" : "default"}
						lang={t("locale")}
						data-mm-chat={answer ? "answer" : "goal"}
						onClick={(event) => {
							if (answer && !source) {
								const commands = commandsAt(event.currentTarget);
								const pane = commands.find((c) => c.command === AnswerPane.id)?.scope;
								const composer = commands.find((c) => c.command === FromAnswer.id);
								if (composer && composer.scope === pane && pane.handlers.get(FromAnswer.id)?.length === 1) {
									composer.handler.run(answer);
									return;
								}
							}
							open(answer, source);
						}}
					/>
				}
			>
				<CallSplitIcon />
			</Tooltip.Trigger>
			<Tooltip.Portal>
				<Tooltip.Positioner side="top">
					<Tooltip.Popup>{label}</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}

export function Foot(props: AnswerFootProps) {
	// Keep the host's own layout, time, copy and quote actions, including touch targets.
	return (
		<props.BuiltIn
			{...props}
			quoteButton={
				<>
					{props.quoteButton}
					{props.answer.markdown && <NewGoal answer={props.answer.markdown} />}
				</>
			}
		/>
	);
}

// An intentional move keeps the return address for this visit and draft only.
export function useWorkspaceOrigin(instance: string, project: string, editing: boolean): Origin | undefined {
	const [source, clear] = usePageSlot(transferred);
	const screen = useScreenId();
	const match = editing && source?.screen === screen && source.instance === instance && source.project === project;
	useLayoutEffect(() => {
		if (source && !match) clear(undefined);
	}, [source, match, clear]);
	return match ? source.replyTo : undefined;
}

export function LaunchHold() {
	const [id] = usePageSlot(activity);
	const [requested, request] = usePageSlot(quick);
	const [, share] = usePageSlot(handoff);
	const { open, close, isOpen } = useSheet();
	const transferring = useRef(false);
	const pending = useRef<Transfer | undefined>(undefined);
	const [, receive] = usePageSlot(transferred);
	const screen = useScreenId();
	const route = useRoute();
	const workspace = route.kind === "home" && route.app?.app === mmPlugin.app("app");
	useLayoutEffect(() => {
		const next = pending.current;
		pending.current = undefined;
		receive(next && workspace ? { ...next, screen } : undefined);
	}, [screen, workspace, receive]);
	useEffect(() => {
		if (!requested) return;
		transferring.current = false;
		open("goal", {
			ended: () => {
				request(false);
				if (!transferring.current) share(undefined);
			},
		});
	}, [open, request, requested, share]);
	const visible = isOpen("goal");
	return id || visible ? (
		<Watch
			id={id}
			visible={visible}
			close={close}
			transfer={(source) => {
				pending.current = source;
				transferring.current = true;
				openWorkspace();
				close();
			}}
		/>
	) : null;
}

// Keep the same transport while a launch is in flight, even after dismissing
// the sheet. Closing an idle sheet releases the extra dashboard subscription.
function Watch({
	id,
	visible,
	close,
	transfer,
}: {
	id: string;
	visible: boolean;
	close: () => void;
	transfer: (source?: Transfer) => void;
}) {
	const { snapshot, call, status, links } = useDashboard();
	const { t } = useUiMessages();
	const ja = t("locale") === "ja";
	const ready = snapshot && call && snapshot.mode === "workspace" && snapshot.projects;
	return (
		<>
			{ready && id && (
				<Tracker
					links={links}
					key={JSON.stringify([snapshot.instance, id])}
					id={id}
					call={call}
					instance={snapshot.instance}
				/>
			)}
			{visible && (
				<SheetFrame title={ja ? "新しい目標" : "New goal"} onClose={close}>
					{ready ? (
						<SheetContents
							key={snapshot.instance}
							snapshot={snapshot}
							projects={ready}
							call={call}
							ja={ja}
							close={close}
							transfer={transfer}
						/>
					) : (
						<output>
							{status === "loading"
								? t("connecting")
								: status === "denied"
									? t("ownerOnly")
									: status === "offline"
										? t("offline")
										: ja
											? "Studio をワークスペース構成で起動してください。"
											: "Start Studio with a workspace configuration."}
						</output>
					)}
				</SheetFrame>
			)}
		</>
	);
}

function SheetContents({
	snapshot,
	projects,
	call,
	ja,
	close,
	transfer,
}: {
	snapshot: Snapshot;
	projects: string[];
	call: WorkspaceCall;
	ja: boolean;
	close: () => void;
	transfer: (source?: Transfer) => void;
}) {
	const { instance, flows } = snapshot;
	const [refresh, reload] = useState(0);
	const [replyTo] = usePageSlot(address);
	const [projectId, setProject] = usePageSlot(scope, instance);
	const [choice, pick] = useChatProject(instance, replyTo);
	const [evidence, attach] = usePageSlot(attachment, instance);
	const [selected] = usePageSlot(selection, instance);
	const [id] = usePageSlot(activity);
	const [source] = usePageSlot(submitted, instance);
	const [, setView] = usePageSlot(view);
	const current = flows.find((flow) => destination(flow.project, flow.id) === selected);
	const project = (replyTo ? choice : projectId) ?? current?.project ?? projects[0] ?? "";
	const workspace = (
		<Button
			data-mm-goal="workspace"
			hierarchy="tertiary"
			onClick={() => {
				setProject(source?.requestId === id ? source.project : project);
				setView("goal");
				transfer(replyTo && !id ? { instance, project, replyTo } : undefined);
			}}
		>
			{ja ? "Micromanager を開く" : "Open Micromanager"}
		</Button>
	);
	return (
		<Stack data-mm-goal="sheet" lang={ja ? "ja" : "en"} align="stretch" gap="medium" className={styles.content}>
			{!id && (
				<RowList>
					<PickRow
						data={{ "data-mm-goal": "project" }}
						label={ja ? "プロジェクト" : "Project"}
						options={[
							{ value: "", label: ja ? "全案件" : "All projects" },
							...projects.map((value) => ({ value, label: value })),
						]}
						value={project}
						onPick={(next) => {
							if (!replyTo && next !== project) attach(undefined);
							if (replyTo) pick(next);
							else setProject(next);
						}}
					/>
				</RowList>
			)}
			{!id && project && projects.includes(project) && (
				<LocalToggle project={project} changed={() => reload((n) => n + 1)} />
			)}
			{!id && project && !projects.includes(project) ? (
				<output>{ja ? "対象プロジェクトを選び直してください。" : "Choose another project."}</output>
			) : (
				<Goal
					key={JSON.stringify([project, refresh])}
					surface="sheet"
					instance={instance}
					project={project}
					ja={ja}
					call={call}
					evidence={replyTo ? undefined : evidence}
					detach={() => !replyTo && attach(undefined)}
					onSubmitted={close}
					replyTo={replyTo}
					secondary={workspace}
				/>
			)}
		</Stack>
	);
}
