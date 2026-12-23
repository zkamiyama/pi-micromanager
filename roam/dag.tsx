// Edit future steps in one transaction. Both the diff and the applied action
// come from Studio. A changing graph can never inherit an old confirmation.
import { Button, Card, Field, Heading, Input, Notice, Stack, TextArea } from "@earendil-works/elanor-react";
import { CheckRow, ConfirmSheet, plugin, RowList, slotOf, useHost, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useRef, useState } from "react";
import styles from "./dag.module.css";
import type { DagInfo, DagScope, Review, Revision } from "./dag-api.ts";
import { draftWarning, useDraftRecord } from "./drafts.ts";
import { type GraphDelta, graphDraft } from "./graph-drafts.ts";
import { criterion, requirements } from "./home-copy.ts";
import { mmPlugin } from "./plugin.ts";
import type { Flow } from "./wire.ts";
import type { WorkspaceCall } from "./workspace-api.ts";

interface Props {
	instance: string;
	flow: Flow;
	call: WorkspaceCall;
	ja: boolean;
	onClose: () => void;
}
type Addition = {
	requirements: string;
	constraints: string;
	nonGoals: string;
	criteria: string;
};
type Draft = {
	id: string;
	after: string[];
	title: string;
	locked: boolean;
	addition?: Addition;
	removed?: boolean;
};
// Keep the owner's text and submission state for this workflow in the tab.
// The original version stays attached. Never restore a preview or its ticket.
type Edits = { steps: Draft[]; reason: string };
type SavedEdit = { revision: number; generation: number } & (
	| { phase: "draft" | "applying" | "uncertain"; edits: Edits }
	| { phase: "saved"; receipt: { revision: number; enabled: boolean } }
);
const drafts = plugin(mmPlugin.name).pageSlot<SavedEdit | undefined>("dag-session", { initial: undefined });
type Stage =
	| { phase: "loading" | "failed" }
	| { phase: "editing"; info: DagInfo }
	| { phase: "review"; info: DagInfo; preview: Review; reviewed: SavedEdit | GraphDelta | null };

// Persist only user edits. Titles and requirements of existing tasks always
// come from a fresh read of the exact graph revision.
function changesOnly(info: DagInfo, edits: Edits, { revision, generation }: DagScope): GraphDelta {
	const original = new Map(info.tasks.map((row) => [row.id, row.after.join(",")]));
	const changes = edits.steps
		.filter((step) => step.addition || step.removed || original.get(step.id) !== step.after.join(","))
		.map(({ id, after, removed, addition, title }) => ({
			id,
			after,
			removed: !!removed,
			addition: addition ? { title, ...addition } : null,
		}));
	return { revision, generation, reason: edits.reason, changes };
}

function restore(delta: GraphDelta, info?: DagInfo) {
	const tasks = new Map<string, Draft>(info?.tasks.map((task) => [task.id, task]));
	const seen = new Set<string>();
	let conflict = false;
	for (const { id, after, removed, addition } of delta.changes) {
		const existing = tasks.get(id);
		if (seen.has(id) || (addition ? !!existing || info?.retired.includes(id) : !existing || existing.locked))
			conflict = true;
		seen.add(id);
		const base = { id, after: [...after], removed, locked: false };
		if (addition) {
			const { title, ...fields } = addition;
			tasks.set(id, { ...base, title, addition: fields });
		} else tasks.set(id, { ...base, title: existing?.title ?? "" });
	}
	return { conflict, edits: { steps: [...tasks.values()], reason: delta.reason } };
}

function Recovery({ steps, reason, ja }: Edits & { ja: boolean }) {
	const fields = steps.map(({ id, title, removed, after, addition }) =>
		[
			`${id} · ${title}${removed ? (ja ? "（削除予定）" : " (remove)") : ""}`,
			`${ja ? "前提工程" : "Prerequisites"} · ${after.join(", ") || (ja ? "なし" : "None")}`,
			...(addition
				? [
						`${ja ? "要件" : "Requirements"} · ${addition.requirements}`,
						`${ja ? "制約" : "Constraints"} · ${addition.constraints}`,
						`${ja ? "対象外" : "Out of scope"} · ${addition.nonGoals}`,
						`${ja ? "合格条件" : "Acceptance criteria"}\n${addition.criteria}`,
					]
				: []),
		].join("\n"),
	);
	return (
		<Field.Root>
			<Field.Label>{ja ? "編集内容の控え" : "Copy of your edits"}</Field.Label>
			<TextArea readOnly rows={8} value={[reason, ...fields].join("\n\n")} />
		</Field.Root>
	);
}

function patch(info: DagInfo, steps: Draft[], reason: string) {
	const change: Revision = { reason, add: [], remove: [], rewire: [] };
	for (const { id, title, after, removed, addition } of steps) {
		if (removed) {
			if (!addition) change.remove.push(id);
		} else if (addition) {
			const criteria = addition.criteria
				.split("\n")
				.map((line) => line.trim())
				.filter(Boolean);
			change.add.push({ id, title, after, ...addition, criteria });
		} else if (info.tasks.find((t) => t.id === id)?.after.join(",") !== after.join(",")) {
			change.rewire.push({ id, after });
		}
	}
	return change;
}

function issue(steps: Draft[], change: Revision, ja: boolean) {
	const active = steps.filter((t) => !t.removed);
	if (!active.length) return ja ? "工程を1件以上残してください。" : "Keep at least one step.";
	const ids = new Set(active.map((t) => t.id));
	const dangling = active.find((t) => t.after.some((id) => !ids.has(id)));
	if (dangling)
		return ja
			? `${dangling.id} の前提工程に削除予定の工程があります。先に前提工程を変更してください。`
			: `A prerequisite of ${dangling.id} is marked for removal. Update its prerequisites first.`;
	// The host validates the same edges again against the actual workflow.
	while (ids.size) {
		const ready = active.filter((t) => ids.has(t.id) && !t.after.some((id) => ids.has(id)));
		if (!ready.length)
			return ja ? "依存関係が循環しています。前提工程を見直してください。" : "Remove the circular dependency.";
		for (const t of ready) ids.delete(t.id);
	}
	for (const t of change.add) {
		if (![t.title, t.requirements, t.constraints, t.nonGoals].every((s) => s.trim()))
			return ja ? `${t.id} の各欄を入力してください。` : `Complete the fields for ${t.id}.`;
		if (
			t.criteria.length < 2 ||
			t.criteria.length > 6 ||
			new Set(t.criteria.map((s) => s.toLowerCase())).size !== t.criteria.length ||
			t.criteria.some((s) => s.length > 350)
		)
			return ja
				? `${t.id} の合格条件を重複なしで2〜6行、各350文字以内で入力してください。`
				: `Enter 2–6 different criteria for ${t.id}, up to 350 characters each.`;
	}
	if (!change.add.length && !change.remove.length && !change.rewire.length)
		return ja
			? "工程を追加・削除するか依存関係を変更してください。"
			: "Add or remove a step, or change prerequisites.";
	if (change.add.length + change.rewire.length + change.remove.length > 32)
		return ja ? "1回に変更できる工程は32件までです。" : "Change up to 32 steps at a time.";
	if (!change.reason.trim()) return ja ? "変更理由を入力してください。" : "Explain the change.";
	return "";
}

function NewFields({
	task,
	edit,
	ja,
}: {
	task: Draft & { addition: Addition };
	edit: (task: Draft) => void;
	ja: boolean;
}) {
	const labels = [
		["requirements", ja ? "要件" : "Requirements", 750],
		["constraints", ja ? "制約" : "Constraints", 350],
		["nonGoals", ja ? "対象外" : "Out of scope", 350],
		["criteria", ja ? "合格条件（1行に1件、2〜6件）" : "Acceptance criteria (2–6 lines)", 2105],
	] as const;
	return (
		<>
			<Field.Root>
				<Field.Label>{ja ? "工程名" : "Step title"}</Field.Label>
				<Input
					data-mm-dag="title"
					value={task.title}
					maxLength={150}
					onValueChange={(title: string) => edit({ ...task, title })}
				/>
			</Field.Root>
			{labels.map(([name, label, max]) => (
				<Field.Root key={name}>
					<Field.Label>{label}</Field.Label>
					<TextArea
						data-mm-dag={name}
						value={task.addition[name]}
						rows={name === "criteria" ? 3 : 2}
						maxLength={max}
						onValueChange={(value: string) => edit({ ...task, addition: { ...task.addition, [name]: value } })}
					/>
				</Field.Root>
			))}
		</>
	);
}

// Mount only the expanded list. A 32-step plan must not create 992
// hidden checkboxes while the owner is typing a requirement on a phone.
function Prerequisites({
	task,
	steps,
	edit,
	ja,
	disabled,
}: {
	task: Draft;
	steps: Draft[];
	edit: (t: Draft) => void;
	ja: boolean;
	disabled: boolean;
}) {
	const [open, setOpen] = useState(false);
	const label = ja ? "前提工程" : "Prerequisites";
	const summary = `${label} · ${task.after.join(ja ? "、" : ", ") || (ja ? "なし" : "None")}`;
	if (task.locked || steps.length === 1) return <span>{summary}</span>;
	const removing = ja ? "削除予定" : "Marked for removal";
	return (
		<details onToggle={(event) => setOpen(event.currentTarget.open)}>
			<summary>{summary}</summary>
			{open && (
				<RowList>
					{steps
						.filter((t) => t.id !== task.id)
						.map((parent) => {
							const checked = task.after.includes(parent.id);
							return (
								<CheckRow
									key={parent.id}
									label={`${parent.id} · ${parent.title}`}
									description={parent.removed ? removing : undefined}
									disabled={disabled || (!checked && !!parent.removed)}
									checked={checked}
									onChange={(on) =>
										edit({
											...task,
											after: on ? [...task.after, parent.id] : task.after.filter((p) => p !== parent.id),
										})
									}
								/>
							);
						})}
				</RowList>
			)}
		</details>
	);
}

function Changes({ review, ja }: { review: Review; ja: boolean }) {
	const ids = new Set([...review.before, ...review.after].map((t) => t.id));
	const none = ja ? "なし" : "None";
	return (
		<>
			<Heading level={3} size={4}>
				{ja ? "変更を確認" : "Review changes"} · {review.revision}
			</Heading>
			<div className={styles.spec}>{review.reason}</div>
			{[...ids].map((id) => {
				const before = review.before.find((t) => t.id === id);
				const after = review.after.find((t) => t.id === id);
				const step = after ?? before;
				if (!step) return null;
				return (
					<Card key={id}>
						<Stack gap="small" align="stretch">
							<strong>
								{!before
									? ja
										? "追加"
										: "Add"
									: !after
										? ja
											? "削除"
											: "Remove"
										: ja
											? "依存関係を変更"
											: "Change prerequisites"}{" "}
								· {id} · {step.title}
							</strong>
							{before && (
								<div>
									{ja ? "変更前の前提工程" : "Previous prerequisites"} · {before.after.join(", ") || none}
								</div>
							)}
							{after && (
								<div>
									{ja ? "変更後の前提工程" : "New prerequisites"} · {after.after.join(", ") || none}
								</div>
							)}
							<div className={styles.spec}>{requirements(step.description, ja)}</div>
							<ul>
								{step.criteria.map((s, i) => (
									<li key={`${i}-${s}`}>{criterion(s, ja)}</li>
								))}
							</ul>
						</Stack>
					</Card>
				);
			})}
			<Notice.Root semantic="warning">
				<Notice.Icon />
				<Notice.Title>
					{review.enabled
						? ja
							? "適用すると自動実行が継続し、実行可能になった工程が始まります。"
							: "Scheduling continues after this edit. New eligible steps may start."
						: ja
							? "適用後も一時停止したままです。"
							: "Scheduling stays paused after this edit."}
				</Notice.Title>
			</Notice.Root>
		</>
	);
}

export function DagEditor(props: Props) {
	return <Session key={JSON.stringify([props.instance, props.flow.project, props.flow.id])} {...props} />;
}

function Session({ instance, flow, call, ja, onClose }: Props) {
	const key = JSON.stringify([instance, flow.project, flow.id]);
	const [stored, remember] = usePageSlot(drafts, key);
	const session = slotOf(useHost(), drafts, key);
	const device = useDraftRecord(graphDraft, key);
	// Roam may finish identifying the owner after the first render.
	const [original] = useState({ revision: flow.revision, generation: flow.generation ?? -1 });
	const entry = stored ?? device.value;
	const source = entry ?? original;
	const { revision, generation } = source;
	const scope = useMemo<DagScope>(
		() => ({
			project: flow.project,
			workflowId: flow.id,
			revision,
			generation,
		}),
		[flow.project, flow.id, revision, generation],
	);
	const [editor, setStage] = useState<Stage>({ phase: "loading" });
	const stage = stored && stored.phase !== "draft" ? stored : editor;
	const active = stage.phase === "editing" || stage.phase === "review";
	const info = active ? stage.info : undefined;
	const restored = !stored && device.value ? restore(device.value, info) : undefined;
	const draft = stored && "edits" in stored ? stored.edits : restored?.edits;
	const save = (edits: Edits) => {
		if (!info) return;
		const delta = changesOnly(info, edits, scope);
		if (delta.reason || delta.changes.length) {
			remember({ phase: "draft", revision, generation, edits });
			device.save(delta);
		} else {
			remember(undefined);
			device.clear();
		}
	};
	const steps: Draft[] = draft?.steps ?? info?.tasks ?? [];
	const reason = draft?.reason ?? "";
	// A second pane can replace the draft or start applying it while this sheet is open.
	const clear = () => {
		if ((session.read() ?? device.handle.read()) !== entry) return;
		device.clear();
		remember(undefined);
		onClose();
	};
	const [warning, setWarning] = useState(false);
	const [discarding, setDiscard] = useState<typeof entry>(null);
	const discard = !!discarding && discarding === entry;
	useEffect(() => {
		if (discarding && !discard) setDiscard(null);
	}, [discarding, discard]);
	const [previewing, setPreviewing] = useState(false);
	const busy = previewing || stage.phase === "applying";
	const sending = useRef(false);
	const data = useRef(call);
	const top = useRef<HTMLDivElement>(null);
	const changed = generation !== flow.generation || revision !== flow.revision;
	const needsInfo = !changed && (!stored || stored.phase === "draft");
	const stale =
		changed ||
		(stage.phase === "review" && stage.reviewed !== (stored ?? device.value)) ||
		(!!info && !!restored?.conflict) ||
		!!(info && draft && info.tasks.some((row) => row.locked !== draft.steps.find((t) => t.id === row.id)?.locked));

	// A feed update may replace the caller. Never reset the owner's draft on refresh.
	useEffect(() => {
		data.current = call;
	}, [call]);
	useEffect(() => {
		if (!needsInfo) return;
		let live = true;
		data.current("dag.info", scope).then(
			(info) => {
				if (!live) return;
				setStage({ phase: "editing", info });
			},
			() => {
				if (live) setStage({ phase: "failed" });
			},
		);
		return () => {
			live = false;
		};
	}, [scope, needsInfo]);
	useEffect(() => {
		if (stage.phase === "review" || stage.phase === "saved" || stage.phase === "uncertain") top.current?.focus();
	}, [stage.phase]);

	const change = info ? patch(info, steps, reason) : undefined;
	const dirty = !!(
		draft &&
		(!change || reason || steps.some((t) => t.addition) || change.remove.length || change.rewire.length)
	);
	const recovery =
		draft && !busy && (stale || info?.barrier || stage.phase === "failed" || stage.phase === "uncertain");
	const invalid =
		change && info && change.add.length > info.remaining
			? ja
				? "追加できる工程数を超えています。"
				: "There are not enough worktrees for these new steps."
			: change
				? issue(steps, change, ja)
				: "";
	const edit = (task: Draft) => {
		setWarning(false);
		save({ steps: steps.map((t) => (task.id === t.id ? task : t)), reason });
	};
	const add = () => {
		if (!info) return;
		const taken = new Set([...info.retired, ...steps.map((t) => t.id)]);
		let index = 1;
		while (taken.has(`step-${index}`)) index++;
		save({
			reason,
			steps: [
				...steps,
				{
					id: `step-${index}`,
					title: "",
					after: [],
					locked: false,
					addition: { requirements: "", constraints: "", nonGoals: "", criteria: "" },
				},
			],
		});
		setWarning(false);
	};
	const submit = async () => {
		if (!active || !change || stale || invalid || sending.current || discard) return;
		if ((session.read() ?? device.handle.read()) !== entry) return;
		sending.current = true;
		setWarning(false);
		try {
			if (stage.phase === "editing") {
				setPreviewing(true);
				const preview = await call("dag.preview", { ...scope, change });
				setStage({ phase: "review", info: stage.info, preview, reviewed: stored ?? device.value });
			} else {
				setStage({ phase: "loading" }); // Retire the one-use ticket before dispatch.
				remember({ phase: "applying", revision, generation, edits: { steps, reason } });
				device.clear();
				const receipt = await call("dag.apply", { ...scope, ticket: stage.preview.ticket });
				remember(
					receipt.revision === stage.preview.revision
						? { phase: "saved", revision, generation, receipt }
						: { phase: "uncertain", revision, generation, edits: { steps, reason } },
				);
			}
		} catch {
			if (stage.phase === "review") remember({ phase: "uncertain", revision, generation, edits: { steps, reason } });
			else setWarning(true);
		} finally {
			sending.current = false;
			setPreviewing(false);
		}
	};
	return (
		<div
			ref={top}
			tabIndex={-1}
			className={styles.editor}
			data-mm-dag={stage.phase === "editing" ? "ready" : stage.phase}
		>
			<Stack align="stretch" gap="medium">
				<Heading level={2} size={3}>
					{ja ? "タスクグラフを編集" : "Edit Task Graph"} · {flow.title}
				</Heading>
				<span className={styles.caption}>
					{scope.project} / {scope.workflowId} · {ja ? "変更前のリビジョン" : "Original revision"} {scope.revision}
				</span>
				{device.failed && <div role="alert">{draftWarning(ja)}</div>}
				{stage.phase === "loading" && !stale && <output>{ja ? "工程を確認中…" : "Checking steps…"}</output>}
				{stage.phase === "failed" && !stale && (
					<div role="alert">
						{ja
							? "編集できません。最新のタスクグラフを開き直してください。"
							: "Editing unavailable. Reopen from the current Task Graph."}
					</div>
				)}
				{(active || stage.phase === "loading" || stage.phase === "failed") && stale && !busy && (
					<div role="alert">
						{ja
							? "タスクグラフまたは実行状態が変わりました。最新のタスクグラフから開き直してください。"
							: "The Task Graph or its schedule changed. Reopen the current Task Graph."}
					</div>
				)}
				{info?.barrier && (
					<div role="alert">
						{ja
							? "介入への対応中や最終統合中は編集できません。"
							: "Editing is locked during an intervention or final integration."}
					</div>
				)}
				{stage.phase === "editing" && !stage.info.barrier && !stale && (
					<fieldset disabled={busy || stale}>
						<Stack align="stretch" gap="medium">
							<div>
								{ja
									? "未着手の工程を編集できます。置き換えるときは元の工程を削除し、新しい工程を追加して依存関係をつなぎ直してください。"
									: "Edit steps that have not started. To replace one, remove it, add the new step and reconnect its dependents."}
							</div>
							{steps.map((task) => (
								<Card key={task.id} data-mm-dag-id={task.id}>
									<Stack align="stretch" gap="small">
										<Stack direction="row" wrap="wrap" align="center" gap="auto">
											<strong>
												{task.id} · {task.title || (ja ? "新しい工程" : "New step")}
											</strong>
											{task.locked ? (
												<span className={styles.caption}>{ja ? "編集不可" : "Locked"}</span>
											) : (
												<Button
													hierarchy="secondary"
													disabled={busy || stale}
													onClick={() => edit({ ...task, removed: !task.removed })}
												>
													{task.removed ? (ja ? "元に戻す" : "Restore") : ja ? "削除" : "Remove"}
												</Button>
											)}
										</Stack>
										{task.removed ? (
											<span>{ja ? "削除予定" : "Marked for removal"}</span>
										) : (
											<>
												{task.addition && (
													<NewFields task={{ ...task, addition: task.addition }} edit={edit} ja={ja} />
												)}
												<Prerequisites
													task={task}
													steps={steps}
													edit={edit}
													ja={ja}
													disabled={busy || stale}
												/>
											</>
										)}
									</Stack>
								</Card>
							))}
							<Button
								hierarchy="secondary"
								data-mm-dag="add"
								disabled={
									busy || stale || steps.filter((t) => t.addition && !t.removed).length >= stage.info.remaining
								}
								onClick={add}
							>
								{ja ? "工程を追加" : "Add step"}
							</Button>
							<Field.Root>
								<Field.Label>{ja ? "変更理由" : "Reason for change"}</Field.Label>
								<TextArea
									data-mm-dag="reason"
									rows={2}
									maxLength={750}
									value={reason}
									onValueChange={(s: string) => {
										save({ steps, reason: s });
										setWarning(false);
									}}
								/>
							</Field.Root>
							{invalid && <output className={styles.caption}>{invalid}</output>}
							{warning && (
								<div role="alert">
									{ja
										? "プレビューを表示できません。工程の状態や依存関係を確認し、機密情報を取り除いてください。"
										: "Cannot preview changes. Check step status and prerequisites, and remove sensitive information."}
								</div>
							)}
							<Button
								data-mm-dag="preview"
								pending={busy}
								disabled={busy || !!invalid || stale}
								onClick={submit}
							>
								{ja ? "変更内容を確認" : "Preview changes"}
							</Button>
						</Stack>
					</fieldset>
				)}
				{stage.phase === "review" && !stale && (
					<>
						<Changes review={stage.preview} ja={ja} />
						<Button data-mm-dag="apply" pending={busy} disabled={busy} onClick={submit}>
							{ja ? "変更を適用" : "Apply changes"}
						</Button>
						<Button
							hierarchy="secondary"
							disabled={busy}
							onClick={() => setStage({ phase: "editing", info: stage.info })}
						>
							{ja ? "編集に戻る" : "Back to edit"}
						</Button>
					</>
				)}
				{stage.phase === "applying" && <output>{ja ? "変更を保存中…" : "Saving changes…"}</output>}
				{stage.phase === "saved" && (
					<output>
						{ja
							? `リビジョン ${stage.receipt.revision} を保存しました。`
							: `Saved revision ${stage.receipt.revision}. `}
						{stage.receipt.enabled
							? ja
								? "保存時点では自動実行が有効でした。"
								: "Scheduling was on when saved."
							: ja
								? "保存時点では自動実行が一時停止中でした。"
								: "Scheduling was paused when saved."}
					</output>
				)}
				{stage.phase === "uncertain" && (
					<div role="alert">
						{ja
							? "保存を確認できません。再編集する前に最新のタスクグラフを確認してください。"
							: "Save not confirmed. Check the current Task Graph before making another edit."}
					</div>
				)}
				{recovery && (
					<>
						<div className={styles.caption}>
							{ja
								? "グラフに戻っても、このタブに控えが残ります。新たに編集するには、必要な内容をコピーしてから控えを破棄してください。"
								: "This tab keeps your edits when you return to the graph. Copy what you need, then discard this copy to start a new edit."}
						</div>
						<Recovery {...draft} ja={ja} />
						<Button hierarchy="tertiary" onClick={() => setDiscard(entry)}>
							{ja ? "控えを破棄" : "Discard copy"}
						</Button>
					</>
				)}
				<Button
					hierarchy="secondary"
					data-mm-dag="close"
					disabled={busy}
					onClick={() => (recovery ? onClose() : dirty ? setDiscard(entry) : clear())}
				>
					{ja ? "タスクグラフに戻る" : "Back to Task Graph"}
				</Button>
				{discard && (
					<ConfirmSheet
						title={
							recovery
								? ja
									? "編集内容の控えを破棄しますか？"
									: "Discard the copy of your edits?"
								: ja
									? "未保存の変更を破棄しますか？"
									: "Discard unsaved edits?"
						}
						text={`${scope.project} / ${scope.workflowId}`}
						act={ja ? "破棄" : "Discard"}
						danger
						onClose={() => setDiscard(null)}
						onConfirm={async () => clear()}
					/>
				)}
			</Stack>
		</div>
	);
}
