// One page-level sheet outlives the chat button that opened it. Roam can recycle
// a transcript row or move a control into its phone overflow menu at any time.
import { Button, IconButton, Input, Stack, Tooltip } from "@earendil-works/elanor-react";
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
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { AnswerFootProps, ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Goal } from "./goal.tsx";
import { useDashboard } from "./hook.ts";
import styles from "./launch.module.css";
import {
	activity,
	handoff,
	openWorkspace,
	originKey,
	scope,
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
import type { LocalMode, WorkspaceCall } from "./workspace-api.ts";

const projectChoice = plugin(mmPlugin.name).pageSlot<string | null>("chat-destination", {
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

// The "below" slot stays visible even when phone controls move into an overflow menu.
export function ReturnSource({ where }: ComposerButtonProps) {
	const open = useOpenGoal();
	useCommand(FromAnswer, open ? (answer) => open(answer, originOf(where)) : undefined);
	const { workspace, session, conversation } = where;
	if (!open || !session || !conversation) return null;
	const origin = { workspace, session, conversation };
	return <InlineOrder key={originKey(origin)} origin={origin} />;
}

type Conversation = Required<ComposerButtonProps["where"]>;

type ToggleProps = { changed?: () => void; recheck?: () => Promise<boolean> };
export function LocalToggle({ project, changed, recheck }: { project: string } & ToggleProps) {
	const { snapshot, call } = useDashboard();
	const mode = snapshot?.localModes?.find((m) => m.project === project);
	if (!mode?.version || !call || !snapshot?.projects?.includes(project) || snapshot.truncated) return null;
	// Retire pending writes and acknowledgements on a project, host or policy change.
	return (
		<ModeSwitch
			key={JSON.stringify([snapshot.instance, project, mode.version])}
			mode={mode}
			call={call}
			changed={changed}
			recheck={recheck}
		/>
	);
}

function ModeSwitch({ mode, call, changed, recheck }: { mode: LocalMode; call: WorkspaceCall } & ToggleProps) {
	const { t } = useUiMessages();
	const ja = t("locale") === "ja";
	const [state, set] = useState<"idle" | "saving" | "saved" | "error">("idle");
	const live = useRef(false);
	useLayoutEffect(() => {
		live.current = true;
		return () => {
			live.current = false;
		};
	}, []);
	const label = ja
		? "新しいグラフの実装と検証を委任し、ローカルコミットと統合を自動承認。QCは必須。外部公開なし。"
		: "Delegate implementation and checks; auto-approve local commits and integration for new graphs. QC required. No publishing.";
	return (
		<span className={styles.mode}>
			<button
				type="button"
				role="switch"
				aria-checked={state === "saved" ? !mode.enabled : mode.enabled}
				aria-label={`YOLO · ${mode.project}. ${label}`}
				title={label}
				data-mm-yolo={mode.project}
				disabled={state === "saving" || state === "saved"}
				onClick={async () => {
					set("saving");
					try {
						if (recheck && (!(await recheck()) || !live.current)) return;
						const result = await call("goal.yolo", { ...mode, enabled: !mode.enabled });
						if (
							result.project !== mode.project ||
							result.enabled !== !mode.enabled ||
							typeof result.version !== "string" ||
							!result.version ||
							result.version === mode.version
						)
							throw Error();
						if (!live.current) return;
						// Show the confirmed change but don't reuse the old version while the dashboard catches up.
						set("saved");
						changed?.();
					} catch {
						set("error");
					}
				}}
			>
				<span aria-hidden="true" />
				YOLO · <bdi>{mode.project}</bdi>
			</button>
			{state === "error" && <small role="alert">{ja ? "設定を確認してください" : "Check current settings"}</small>}
		</span>
	);
}

// The location only invalidates the lookup. The owner remote verifies the folder;
// neither a saved editor choice nor a single listed project binds ordinary chat.
function ChatMode({ origin, ja, choose }: { origin: Conversation; ja: boolean; choose?: () => void }) {
	const location = useConversationLocation(origin.session, origin.conversation);
	const { snapshot, call } = useDashboard();
	const projects = snapshot?.projects ?? [];
	const modes = snapshot?.localModes ?? [];
	const ready = call && projects.length && modes.length && !snapshot?.truncated && location.kind !== "loading";
	const [revision, invalidate] = useState(0);
	const project = useTarget(null, origin, ready ? call : undefined, projects, location, revision);
	// Repository rebindings can preserve both the project list and the mode version.
	const recheck = async () => {
		if (call && (await call("goal.destination", origin)).project === project) return true;
		invalidate((n) => n + 1);
		return false;
	};
	if (ready && project && projects.includes(project) && modes.some((m) => m.project === project && m.version))
		return <LocalToggle project={project} recheck={recheck} />;
	return (
		<Button
			type="button"
			density="compact"
			hierarchy="tertiary"
			data-mm-chat="yolo-project"
			disabled={!ready || !choose}
			onClick={choose}
		>
			YOLO · {ja ? "プロジェクトを選択" : "Choose project"}
		</Button>
	);
}

function InlineOrder({ origin }: { origin: Conversation }) {
	const [active, setActive] = useState(false);
	const { t } = useUiMessages();
	const ja = t("locale") === "ja";
	const [id] = usePageSlot(activity);
	if (!active) {
		const open = () => setActive(true);
		return (
			<span className={styles.bar} data-mm-chat="bar" lang={t("locale")}>
				<Button
					type="button"
					density="compact"
					hierarchy="tertiary"
					data-mm-chat="dag"
					disabled={!!id}
					onClick={open}
				>
					DAG
				</Button>
				<ChatMode origin={origin} ja={ja} choose={id ? undefined : open} />
			</span>
		);
	}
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
	const project = useTarget(choice, origin, call, projects);
	if (!snapshot || !call || snapshot.mode !== "workspace")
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
			<Target
				key={JSON.stringify([snapshot.instance, origin])}
				inline
				call={call}
				ja={ja}
				project={project}
				pick={pick}
				projects={projects}
			/>
			{project && projects.includes(project) && (
				<LocalToggle project={project} changed={() => reload((n) => n + 1)} />
			)}
			{project && projects.includes(project) ? (
				<Goal
					localModes={snapshot.localModes}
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
export function useWorkspaceTransfer(instance: string, project: string, editing: boolean): Transfer | undefined {
	const [source, clear] = usePageSlot(transferred);
	const [, discard] = usePageSlot(handoff);
	const screen = useScreenId();
	const match = editing && source?.screen === screen && source.instance === instance && source.project === project;
	useLayoutEffect(() => {
		if (source && !match) {
			clear(undefined);
			discard((offer) => (offer?.origin === originKey(source.replyTo) ? undefined : offer));
		}
	}, [source, match, clear, discard]);
	return match ? source : undefined;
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
	const { instance } = snapshot;
	const [refresh, reload] = useState(0);
	const [replyTo] = usePageSlot(address);
	const [, setProject] = usePageSlot(scope, instance);
	const [choice, pick] = useChatProject(instance, replyTo);

	const [id] = usePageSlot(activity);
	const [source] = usePageSlot(submitted, instance);
	const [, setView] = usePageSlot(view);
	const project = useTarget(choice, replyTo, call, projects);
	const workspace = (
		<Button
			data-mm-goal="workspace"
			hierarchy="tertiary"
			onClick={() => {
				setProject(source?.requestId === id ? source.project : project);
				setView("goal");
				transfer(!id ? { instance, project, replyTo } : undefined);
			}}
		>
			{ja ? "Micromanager を開く" : "Open Micromanager"}
		</Button>
	);
	return (
		<Stack data-mm-goal="sheet" lang={ja ? "ja" : "en"} align="stretch" gap="medium" className={styles.content}>
			{!id && (
				<Target
					key={JSON.stringify([instance, replyTo])}
					call={call}
					ja={ja}
					project={project}
					pick={pick}
					projects={projects}
				/>
			)}
			{!id && project && projects.includes(project) && (
				<LocalToggle project={project} changed={() => reload((n) => n + 1)} />
			)}
			{!id && !projects.includes(project) ? (
				<output>{ja ? "発注先を選択してください。" : "Choose a project."}</output>
			) : (
				<Goal
					localModes={snapshot.localModes}
					key={JSON.stringify([project, refresh])}
					surface="sheet"
					instance={instance}
					project={project}
					ja={ja}
					call={call}
					evidence={undefined}
					detach={() => {}}
					onSubmitted={close}
					replyTo={replyTo}
					secondary={workspace}
				/>
			)}
		</Stack>
	);
}

function useTarget(
	choice: string | null,
	origin: Origin | undefined,
	call: WorkspaceCall | undefined,
	projects: string[],
	location?: ReturnType<typeof useConversationLocation>,
	revision = 0,
) {
	const { workspace, session, conversation } = origin ?? {};
	const key = JSON.stringify([projects, revision, location?.kind === "ready" ? location.chosen : location?.kind]);
	// Composer props and snapshot arrays can be recreated on every render. Only
	// invalidate on a different address, location, project list or live transport.
	const request = useMemo(
		() =>
			choice === null && workspace && session && conversation && call
				? { key, call, origin: { workspace, session, conversation } }
				: undefined,
		[choice, workspace, session, conversation, call, key],
	);
	const [match, set] = useState<{ request: typeof request; project: string | null }>();
	useEffect(() => {
		if (!request) return;
		let live = true;
		void request.call("goal.destination", request.origin).then(
			(result) => {
				if (live) set({ request, project: result.project });
			},
			() => {},
		);
		return () => {
			live = false;
		};
	}, [request]);
	return choice ?? (request && match?.request === request ? match.project : null) ?? "";
}
function Target({
	call,
	projects,
	ja,
	project,
	pick,
	inline,
}: {
	call: WorkspaceCall;
	projects: string[];
	ja: boolean;
	project: string;
	pick: (id: string) => void;
	inline?: boolean;
}) {
	const [allowed, allow] = useState(false),
		[name, edit] = useState(""),
		[busy, saving] = useState(false),
		[failed, fail] = useState(false);
	useEffect(() => {
		let live = true;
		void call("goal.context", { project: "" }).then(
			(c) => {
				if (live) allow(c.canCreate);
			},
			() => {},
		);
		return () => {
			live = false;
		};
	}, [call]);
	const valid =
		/^[a-z][a-z0-9-]{0,38}$/.test(name) && !["constructor", "prototype", "new", ...projects].includes(name);
	const create = async () => {
		if (!valid || busy) return;
		saving(true);
		fail(false);
		try {
			const result = await call("goal.create", { project: name });
			if (result.project !== name) throw Error();
			pick(name);
		} catch {
			fail(true);
		} finally {
			saving(false);
		}
	};
	return (
		<>
			<RowList>
				<PickRow
					data={inline ? { "data-mm-order": "project" } : { "data-mm-goal": "project" }}
					label={inline ? (ja ? "発注先" : "DAG project") : ja ? "プロジェクト" : "Project"}
					options={[
						{ value: "", label: ja ? "未選択" : "Choose a project" },
						...projects.map((value) => ({ value, label: value })),
						...(allowed ? [{ value: "+", label: ja ? "新規作成…" : "New project…" }] : []),
					]}
					value={project}
					onPick={busy ? undefined : pick}
				/>
			</RowList>
			{project === "+" && allowed && (
				<Stack gap="small">
					<Input
						data-mm-create="name"
						aria-label={ja ? "プロジェクト名" : "Project ID"}
						placeholder="my-project"
						value={name}
						disabled={busy}
						onChange={(e) => edit(e.target.value)}
					/>
					<span>
						{ja
							? "英小文字で始まる英小文字・数字・ハイフン、39文字以内。空のGitリポジトリを作成します。"
							: "Start with a lowercase letter. Use lowercase letters, digits and hyphens, up to 39 characters. Creates an empty Git repository."}
					</span>
					<Button data-mm-create="submit" disabled={busy || !valid} onClick={create}>
						{ja ? "作成して選択" : "Create and select"}
					</Button>
					{failed && (
						<output>
							{ja
								? "作成できませんでした。発注先一覧を確認してください。"
								: "Creation unconfirmed. Check the project list."}
						</output>
					)}
				</Stack>
			)}
		</>
	);
}
