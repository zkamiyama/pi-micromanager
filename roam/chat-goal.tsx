// One page-level sheet outlives the chat button that opened it. Roam can recycle
// a transcript row or move a control into its phone overflow menu at any time.
import { Button, IconButton, Stack, Tooltip } from "@earendil-works/elanor-react";
import {
	CallSplitIcon,
	PickRow,
	plugin,
	RowList,
	SheetFrame,
	useMe,
	useMessages,
	usePageSlot,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import type { AnswerFootProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef } from "react";
import { Goal } from "./goal.tsx";
import { useDashboard } from "./hook.ts";
import styles from "./launch.module.css";
import {
	activity,
	attachment,
	destination,
	handoff,
	openWorkspace,
	scope,
	selection,
	Tracker,
	view,
} from "./launch.tsx";
import { messages } from "./messages.ts";
import { mmPlugin } from "./plugin.ts";
import type { Snapshot } from "./wire.ts";
import type { WorkspaceCall } from "./workspace-api.ts";

const quick = plugin(mmPlugin.name).pageSlot<boolean>("chat-goal", { initial: false });

export function NewGoal({ answer = "" }: { answer?: string }) {
	const me = useMe();
	const { t } = useMessages(messages);
	const ja = t("locale") === "ja";
	const [, share] = usePageSlot(handoff);
	const [, request] = usePageSlot(quick);
	if (me?.kind !== "person" || !me.owner) return null;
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
						data-mm-chat={answer ? "answer" : "goal"}
						onClick={() => {
							share(answer);
							request(true);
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

export function LaunchHold() {
	const [id] = usePageSlot(activity);
	const [requested, request] = usePageSlot(quick);
	const [, share] = usePageSlot(handoff);
	const { open, close, isOpen } = useSheet();
	const transferring = useRef(false);
	useEffect(() => {
		if (!requested) return;
		transferring.current = false;
		open("goal", {
			ended: () => {
				request(false);
				if (!transferring.current) share("");
			},
		});
	}, [open, request, requested, share]);
	const visible = isOpen("goal");
	return id || visible ? (
		<Watch
			id={id}
			visible={visible}
			close={close}
			transfer={() => {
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
	transfer: () => void;
}) {
	const { snapshot, call, status } = useDashboard();
	const { t } = useMessages(messages);
	const ja = t("locale") === "ja";
	const ready = snapshot && call && snapshot.mode === "workspace" && snapshot.projects;
	return (
		<>
			{ready && id && (
				<Tracker key={JSON.stringify([snapshot.instance, id])} id={id} call={call} instance={snapshot.instance} />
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
	transfer: () => void;
}) {
	const { instance, flows } = snapshot;
	const [projectId, setProject] = usePageSlot(scope, instance);
	const [evidence, attach] = usePageSlot(attachment, instance);
	const [selected] = usePageSlot(selection, instance);
	const [id] = usePageSlot(activity);
	const [, setView] = usePageSlot(view);
	const current = flows.find((flow) => destination(flow.project, flow.id) === selected);
	const project = projectId ?? current?.project ?? projects[0] ?? "";
	const workspace = (
		<Button
			data-mm-goal="workspace"
			hierarchy="tertiary"
			onClick={() => {
				setProject(project);
				setView("goal");
				transfer();
			}}
		>
			{ja ? "Micromanager を開く" : "Open Micromanager"}
		</Button>
	);
	return (
		<Stack data-mm-goal="sheet" align="stretch" gap="medium" className={styles.content}>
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
							if (next !== project) attach(undefined);
							setProject(next);
						}}
					/>
				</RowList>
			)}
			{!id && project && !projects.includes(project) ? (
				<output>{ja ? "対象プロジェクトを選び直してください。" : "Choose another project."}</output>
			) : (
				<Goal
					key={project}
					instance={instance}
					project={project}
					ja={ja}
					call={call}
					evidence={evidence}
					detach={() => attach(undefined)}
					onSubmitted={close}
					secondary={workspace}
				/>
			)}
		</Stack>
	);
}
