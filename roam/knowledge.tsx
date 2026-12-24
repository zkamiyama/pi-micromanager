// Persist only edits. Reading a note, suggestion, search or preview must not copy it into browser storage.
import { Button, Field, Form, IconButton, Search as SearchBox, Stack, TextArea } from "@earendil-works/elanor-react";
import { bool, nullable, obj, type Static, str } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	AddIcon,
	ArrowUpwardIcon,
	CheckRow,
	ChoiceRow,
	ConfirmSheet,
	DeleteIcon,
	DescriptionIcon,
	EditIcon,
	ErrorLine,
	KeepIcon,
	plugin,
	RefreshIcon,
	RowHeading,
	RowList,
	RowNote,
	SheetFrame,
	slotOf,
	TextRow,
	useHost,
	usePageSlot,
	useSheet,
	VisibilityIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { draftWarning, unsaved } from "./drafts.ts";
import styles from "./knowledge.module.css";
import type { Evidence, Notes, Recall, SearchResults } from "./knowledge-api.ts";
import { mmPlugin } from "./plugin.ts";
import type { WorkspaceCall } from "./workspace-api.ts";
import { useWorkspaceWrite } from "./write.ts";

interface Props {
	instance: string;
	project: string;
	projects: string[];
	call: WorkspaceCall;
	ja: boolean;
	onAttach: (evidence: Evidence) => void;
}

export function Knowledge({ instance, project, projects, call, ja, onAttach }: Props) {
	if (project && !projects.includes(project))
		return <output>{ja ? "案件を選び直してください。" : "Choose an available project."}</output>;
	return (
		<div key={JSON.stringify([instance, project])}>
			<Search project={project} projects={projects} call={call} ja={ja} onAttach={onAttach} />
			{project ? (
				<Memory instance={instance} project={project} call={call} ja={ja} />
			) : (
				<>
					<RowHeading>{ja ? "プロジェクトの長期記憶" : "Project memory"}</RowHeading>
					<RowNote>
						{ja
							? "案件を選ぶと プロジェクトの長期記憶を管理できます。"
							: "Select a project to manage its Project memory."}
					</RowNote>
				</>
			)}
		</div>
	);
}

type Edit = Notes["items"][number] | Notes["suggestions"][number];
type Note = Notes["items"][number];
type MemoryProps = Pick<Props, "instance" | "project" | "call" | "ja">;
type Draft = { revision: string; id?: string; runId?: string; source?: string; text: string; pin: boolean };
const drafts = plugin(mmPlugin.name).pageSlot<Draft | undefined>("note-drafts", { initial: undefined });
const reference = str({ min: 1, max: 128 });
const delta = obj({
	revision: reference,
	id: nullable(reference),
	runId: nullable(reference),
	pin: bool(),
	text: nullable(str()),
});
type Delta = Static<typeof delta>;
const changes = plugin(mmPlugin.name).pageSlot<Delta | null>("unsent-note", {
	initial: null,
	stored: { version: 1, evict: "last", schema: nullable(delta) },
});

// A pin-only change borrows the server's words only on the original revision.
function resume(change: Delta | null, notes?: Notes): Draft | undefined {
	if (!change || !notes) return;
	const { revision, id, runId, pin } = change;
	const base =
		revision === notes.revision
			? (notes.items.find((n) => n.id === id) ?? notes.suggestions.find((n) => n.runId === runId))
			: undefined;
	return {
		revision,
		pin,
		text: change.text ?? base?.text ?? "",
		...(id && { id }),
		...(runId && { runId }),
		...(base?.source && { source: base.source }),
	};
}

function mode(search: Notes["search"], ja: boolean) {
	if (search === "local") return ja ? "キーワードと意味で検索" : "Keyword and semantic search";
	if (search === "unavailable")
		return ja
			? "意味検索は現在利用できないため、キーワードのみで検索します。"
			: "Keyword search only. Semantic search is unavailable.";
	return ja ? "キーワードで検索" : "Keyword search";
}

function memoryError(error: Error, ja: boolean) {
	const reason = error.message;
	switch (reason) {
		case "Project unavailable":
			return ja ? "利用できる案件を選び直してください。" : "Choose an available project.";
		case "Up to 128 notes per project":
			return ja
				? "この案件には128件のメモがあります。先に不要なメモを削除してください。"
				: "This project has 128 notes. Delete a note to add another.";
		case "Review the current QC candidates":
			return ja ? "QC のメモ候補を再読み込みして確認してください。" : "Reload and review the latest QC suggestions.";
		case "Up to four pinned notes":
			return ja ? "固定できるメモは4件までです。" : "You can pin up to four notes.";
		case "Note already saved":
			return ja ? "このメモは保存済みです。" : "This note is already saved.";
		case "Use 1–360 characters without sensitive data":
			return ja
				? "機密情報を含めず、1〜360文字で入力してください。"
				: "Enter 1–360 characters without sensitive information.";
		case "Memory changed. Reload and review the current notes.":
			return ja ? "メモが変更されました。再読み込みして確認してください。" : reason;
		default:
			return ja
				? "結果を確認できません。再読み込みして最新のメモを確認してください。"
				: "Could not confirm the result. Reload to check the current notes.";
	}
}

function Memory({ instance, project, call, ja }: MemoryProps) {
	const write = useWorkspaceWrite(instance, project, "notes");
	const [notes, setNotes] = useState<Notes>();
	const key = JSON.stringify(["note", instance, project]);
	const host = useHost();
	const [local, setEditing] = usePageSlot(drafts, key);
	const [stored] = usePageSlot(changes, key);
	const device = slotOf(host, changes, key);
	const [storageError, warn] = usePageSlot(unsaved, key);
	const editing = local ?? resume(stored, notes);
	const { text = "", pin = false } = editing ?? {};
	const [question, setQuestion] = useState("");
	const [recall, setRecall] = useState<Recall>();
	const [pending, setPending] = useState(true);
	const [deleting, setDeleting] = useState<Note>();
	const [message, setMessage] = useState<"save" | "forget">();
	const [error, setError] = useState<Error>();
	const sheet = useSheet();
	const [initialCall] = useState(() => call);
	useEffect(() => {
		if (write.waiting) return;
		let active = true;
		initialCall("knowledge.list", { project })
			.then(
				(value) => {
					if (active) setNotes(value);
				},
				(e) => {
					if (active) setError(e instanceof Error ? e : Error());
				},
			)
			.finally(() => {
				if (active) setPending(false);
			});
		return () => {
			active = false;
		};
	}, [initialCall, project, write.waiting]);

	const count = notes?.items.filter((note) => note.pinned).length ?? 0;
	const saved = notes?.items.find((note) => note.id === editing?.id);
	const suggested = notes?.suggestions.find((note) => note.runId === editing?.runId);
	const stale = !!(
		notes &&
		editing &&
		(notes.revision !== editing.revision ||
			(editing.id && (!saved || editing.runId)) ||
			(editing.runId && !suggested))
	);
	const draft = !!editing && (stale || !saved || saved.text !== text || saved.pinned !== pin);
	const valid = draft && !stale && text.trim() && text.length <= 360 && (saved || (notes && notes.items.length < 128));
	function edit(note?: Edit) {
		if (notes && note) {
			setEditing({
				revision: notes.revision,
				text: note.text,
				pin: "pinned" in note && note.pinned,
				...("id" in note ? { id: note.id } : { runId: note.runId }),
				...(note.source ? { source: note.source } : {}),
			});
			sheet.open("edit");
		} else {
			setEditing((current) => (current === editing ? undefined : current));
			sheet.close();
		}
		setRecall(undefined);
		setMessage(undefined);
		setError(undefined);
	}

	function update(text: string, pin: boolean) {
		if (!notes || stale) return;
		setEditing(
			text || pin || editing?.id || editing?.runId ? { revision: notes.revision, ...editing, text, pin } : undefined,
		);
		const original = saved?.text ?? suggested?.text ?? "";
		if (text === original && pin === (saved?.pinned ?? false)) {
			device.remove();
			warn(false);
		} else {
			const kept = device.set({
				revision: notes.revision,
				id: editing?.id ?? null,
				runId: editing?.runId ?? null,
				text: text === original ? null : text,
				pin,
			});
			if (!kept) device.remove();
			warn(!kept);
		}
		setRecall(undefined);
	}

	function retire() {
		if (device.read() !== stored || slotOf(host, drafts, key).read() !== local) return false;
		device.remove();
		warn(false);
		return true;
	}

	async function change(action: "save" | "forget" | "reload") {
		if (pending || (action !== "reload" && !write.begin())) return;
		setPending(true);
		setMessage(undefined);
		setError(undefined);
		setRecall(undefined);
		try {
			if (action === "reload") {
				setNotes(await call("knowledge.list", { project }));
				return;
			}
			if (!notes) return;
			const scope = { project, revision: notes.revision };
			if (action === "forget") {
				if (!deleting) return;
				setNotes(await call("knowledge.forget", { ...scope, id: deleting.id }));
			} else {
				if (!valid || !retire()) return;
				// Keep a failed submission available on this page. A late reply never retires a new edit.
				setEditing(editing);
				setNotes(
					await call("knowledge.save", {
						...scope,
						text: text.trim(),
						pinned: pin,
						...(saved ? { id: saved.id } : {}),
						...(editing?.runId ? { runId: editing.runId } : {}),
					}),
				);
			}
			edit();
			setMessage(action);
		} catch (e) {
			setError(e instanceof Error ? e : Error());
		} finally {
			setDeleting(undefined);
			setPending(false);
			if (action !== "reload") write.end();
		}
	}

	async function preview() {
		if (!notes || !question.trim() || question.length > 3000 || pending || draft) return;
		setPending(true);
		setError(undefined);
		setMessage(undefined);
		setRecall(undefined);
		try {
			setRecall(await call("knowledge.preview", { project, revision: notes.revision, text: question }));
		} catch (e) {
			setError(e instanceof Error ? e : Error());
		} finally {
			setPending(false);
		}
	}

	if (write.waiting) return <output>{ja ? "メモの変更を保存中…" : "Saving note changes…"}</output>;
	const title = editing?.id
		? ja
			? "メモを編集"
			: "Edit note"
		: editing?.runId
			? ja
				? "QC のメモ候補を確認"
				: "Review suggested QC note"
			: ja
				? "新しいメモ"
				: "New note";
	const previewName = ja ? "Planner に送るメモを確認" : "Preview project notes locally";
	const status = (
		<>
			{pending && <output>{ja ? "処理中…" : "Working…"}</output>}
			{storageError && <ErrorLine text={draftWarning(ja)} />}
			{error && <ErrorLine text={memoryError(error, ja)} />}
			{stale && (
				<ErrorLine
					text={
						ja
							? "メモが変更されました。必要な内容をコピーし、下書きを破棄して最新のメモを確認してください。"
							: "Notes changed. Copy any text you need, then discard your draft and review the latest notes."
					}
				/>
			)}
		</>
	);
	const reload = ja ? "再読み込み" : "Reload notes";
	const remove = ja ? "削除" : "Delete";
	const editorOpen = sheet.isOpen("edit");
	const previewOpen = sheet.isOpen("preview");
	const privacy = ja
		? "依頼時にこの案件の関連メモを最大6件、Planner に送ります。機密情報は保存しないでください。"
		: "Planner may receive up to six notes with each project request. Never save sensitive information.";
	return (
		<>
			<RowHeading>
				{ja ? "プロジェクトの長期記憶" : "Project memory"} · <bdi>{project}</bdi>
				{notes && ` · ${notes.items.length}/128`}
			</RowHeading>
			{notes && (
				<RowList>
					<ActionRow
						Icon={draft ? EditIcon : AddIcon}
						data={{ "data-mm-memory": "add" }}
						label={draft ? (ja ? "下書きを再開" : "Continue draft") : ja ? "新しいメモ" : "New note"}
						disabled={pending}
						onChoose={() => {
							setMessage(undefined);
							if (!draft) setEditing(undefined);
							sheet.open("edit");
						}}
					/>
					<ActionRow
						Icon={VisibilityIcon}
						data={{ "data-mm-memory": "recall" }}
						label={ja ? "送信するメモを確認" : "Preview project notes"}
						plain
						disabled={pending || draft}
						onChoose={() => {
							setMessage(undefined);
							sheet.open("preview");
						}}
					/>
					{[...notes.suggestions, ...notes.items].map((note) => {
						const existing = "id" in note;
						const metadata = existing
							? [
									note.pinned
										? ja
											? "固定"
											: "Pinned"
										: Date.now() - Date.parse(note.updatedAt) >= 90 * 86400000
											? ja
												? "休止中"
												: "Inactive"
											: "",
									new Date(note.updatedAt).toLocaleDateString(ja ? "ja" : "en"),
									note.source,
								]
									.filter(Boolean)
									.join(" · ")
							: `${ja ? "QC のメモ候補" : "Suggested QC note"} · ${note.source}`;
						return (
							<ChoiceRow
								key={existing ? note.id : note.runId}
								Icon={existing && note.pinned ? KeepIcon : DescriptionIcon}
								name={<span title={note.text}>{note.text}</span>}
								description={metadata}
								end={<EditIcon />}
								data={{ "data-mm-memory": existing ? "edit" : "review" }}
								disabled={draft || pending}
								onChoose={() => edit(note)}
							/>
						);
					})}
				</RowList>
			)}
			<RowNote
				end={
					<IconButton
						hierarchy="tertiary"
						aria-label={reload}
						title={reload}
						disabled={pending}
						onClick={() => void change("reload")}
					>
						<RefreshIcon />
					</IconButton>
				}
			>
				{privacy}
			</RowNote>
			{message && (
				<output>
					{message === "save"
						? ja
							? "メモを保存しました。"
							: "Note saved."
						: ja
							? "メモを削除しました。"
							: "Note deleted."}
				</output>
			)}
			{!editorOpen && !previewOpen && status}
			{notes && editorOpen && (
				<SheetFrame
					title={title}
					onClose={() => {
						if (!draft) setEditing(undefined);
						sheet.close();
					}}
				>
					<Stack align="stretch" gap="medium" className={styles.sheet}>
						<RowNote
							end={
								saved ? (
									<IconButton
										hierarchy="tertiary"
										semantic="negative"
										aria-label={remove}
										title={remove}
										data-mm-memory="delete"
										disabled={pending || draft}
										onClick={() => setDeleting(saved)}
									>
										<DeleteIcon />
									</IconButton>
								) : undefined
							}
						>
							<bdi>{project}</bdi> · {privacy}
						</RowNote>
						<Field.Root invalid={text.length > 360}>
							<TextArea
								data-mm-memory="text"
								aria-label={title}
								rows={4}
								value={text}
								onValueChange={(value) => update(value, pin)}
								disabled={pending}
								readOnly={stale}
							/>
							<Field.Description>
								{text.length}/360 · {notes.items.length}/128 {ja ? "件保存" : "saved"}
							</Field.Description>
						</Field.Root>
						{editing?.source && <RowNote>{editing.source}</RowNote>}
						<RowList>
							<CheckRow
								label={`${ja ? "Planner に毎回送る" : "Always include this note"} · ${count}/4`}
								data={{ "data-mm-memory": "pin" }}
								checked={pin}
								disabled={pending || stale || (!pin && count >= 4 && !saved?.pinned)}
								onChange={(value) => update(text, value)}
							/>
						</RowList>
						{status}
						{!saved && notes.items.length >= 128 && (
							<ErrorLine
								text={
									ja
										? "メモは128件までです。先に不要なメモを削除してください。"
										: "This project has 128 notes. Delete a note to add another."
								}
							/>
						)}
						<Stack direction="row" gap="auto" wrap="wrap">
							<Button
								hierarchy="tertiary"
								disabled={pending}
								onClick={() => {
									if (retire()) edit();
								}}
							>
								{draft ? (ja ? "下書きを破棄" : "Discard draft") : ja ? "キャンセル" : "Cancel"}
							</Button>
							<Button data-mm-memory="save" disabled={!valid || pending} onClick={() => void change("save")}>
								{ja ? "メモを保存" : "Save note"}
							</Button>
						</Stack>
					</Stack>
				</SheetFrame>
			)}
			{notes && previewOpen && (
				<SheetFrame title={previewName} onClose={sheet.close}>
					<Stack align="stretch" gap="medium" className={styles.sheet}>
						<Field.Root invalid={question.length > 3000}>
							<Field.Label>{ja ? "依頼文の例" : "Example request"}</Field.Label>
							<TextArea
								data-mm-memory="query"
								rows={3}
								value={question}
								disabled={pending || draft}
								onValueChange={(value) => {
									setQuestion(value);
									setRecall(undefined);
								}}
							/>
							<Field.Description>
								{mode(recall?.search ?? notes.search, ja)} · {question.length}/3000
							</Field.Description>
						</Field.Root>
						{status}
						<Stack direction="row" gap="auto" wrap="wrap">
							<Button hierarchy="tertiary" onClick={sheet.close}>
								{ja ? "閉じる" : "Close preview"}
							</Button>
							<Button
								data-mm-memory="preview"
								disabled={draft || pending || !question.trim() || question.length > 3000}
								onClick={() => void preview()}
							>
								{ja ? "プレビュー" : "Preview notes"}
							</Button>
						</Stack>
						{recall && (
							<output data-mm-memory="hints" className={styles.text}>
								{recall.hints.map((h) => h.text).join("\n") ||
									(ja ? "該当するメモはありません。" : "No matching notes.")}
							</output>
						)}
					</Stack>
				</SheetFrame>
			)}
			{deleting && (
				<ConfirmSheet
					danger
					title={ja ? "このメモを削除しますか？" : "Delete this note?"}
					text={
						ja
							? "今後の依頼にはこのメモを添付しません。過去の会話には残る場合があります。"
							: "Planner will stop using this note for new requests. It may remain in earlier conversations."
					}
					act={ja ? "削除" : "Delete"}
					onClose={() => setDeleting(undefined)}
					onConfirm={() => change("forget")}
				>
					<strong className={styles.text}>{project}</strong>
					<div className={styles.text}>{deleting.text}</div>
				</ConfirmSheet>
			)}
		</>
	);
}

function Search({ project, projects, call, ja, onAttach }: Omit<Props, "instance">) {
	const [query, setQuery] = useState("");
	const [result, setResult] = useState<SearchResults>();
	const [pending, setPending] = useState(false);
	const [failed, setFailed] = useState(false);
	const term = query.trim();
	const valid = term.length > 0 && term.length <= 120;
	async function search() {
		if (pending || !valid) return;
		setPending(true);
		setFailed(false);
		setResult(undefined);
		try {
			setResult(await call("knowledge.search", { project, query: term }));
		} catch {
			setFailed(true);
		} finally {
			setPending(false);
		}
	}
	// Translate only enum values. The reviewed evidence text stays verbatim.
	const terms = new Map([
		["qc", "QC"],
		["implementation", ja ? "実装" : "Implementation"],
		["pass", ja ? "合格" : "Pass"],
		["fail", ja ? "不合格" : "Fail"],
		["inconclusive", ja ? "判定保留" : "Inconclusive"],
	]);
	const termLabel = (term: string) => terms.get(term) ?? term;
	const placeholder = ja ? "案件・ファイル・失敗内容・実行 ID" : "Project, file, failure or run ID";
	const submit = ja ? "検索" : "Search evidence";
	return (
		<>
			<RowHeading>
				{ja ? "案件横断検索" : "Search across projects"} · {projects.length}
			</RowHeading>
			<Form onFormSubmit={() => void search()}>
				<SearchBox
					aria-label={placeholder}
					placeholder={ja ? "案件・ファイル・実行 ID" : "Project, file or run ID"}
					rootClassName={styles.queryBox}
					data-mm-evidence="query"
					value={query}
					autoComplete="off"
					disabled={pending}
					onValueChange={(value) => {
						setQuery(value);
						setResult(undefined);
						setFailed(false);
					}}
					endAdornment={
						<IconButton
							type="submit"
							hierarchy="tertiary"
							data-mm-evidence="search"
							aria-label={submit}
							title={submit}
							disabled={!valid || pending}
						>
							<ArrowUpwardIcon />
						</IconButton>
					}
				/>
				{term.length > 120 && (
					<ErrorLine text={ja ? "検索語は120文字以内で入力してください。" : "Use up to 120 characters."} />
				)}
			</Form>
			<RowNote>
				{ja
					? "QC 結果とテストの失敗記録をローカルで検索します。検索語はモデルに送りません。"
					: "Search QC results and failed checks locally. The search makes no model calls."}
			</RowNote>
			{pending && <output>{ja ? "検索中…" : "Searching…"}</output>}
			{failed && (
				<div role="alert">{ja ? "検索に失敗しました。再度お試しください。" : "Could not search. Try again."}</div>
			)}
			{result &&
				(!result.rows.length ? (
					<output>{ja ? "一致する記録はありません。" : "No matching evidence."}</output>
				) : (
					<Stack align="stretch" gap="small">
						<output>
							{result.more
								? ja
									? "最新の30件"
									: "Latest 30 matches"
								: ja
									? `${result.rows.length}件が一致`
									: result.rows.length === 1
										? "1 match"
										: `${result.rows.length} matches`}
						</output>
						<strong>
							{ja ? "添付する抜粋" : "Attachment preview"} · {result.excerpt.length}
						</strong>
						<RowNote>
							{ja
								? "添付すると、次の目標を送るときに以下の抜粋だけを Planner に共有します。"
								: "If you attach these results, only the excerpts below go to Planner when you send the goal."}
						</RowNote>
						<RowList>
							{result.excerpt.map((row) => (
								<TextRow
									key={JSON.stringify([row.project, row.workflowId, row.runId])}
									whole
									empty=""
									text={[
										[row.project, row.workflowId, row.taskId, row.runId].join(" / "),
										[
											termLabel(row.kind),
											termLabel(row.outcome),
											(ja ? "試行 " : "Attempt ") + row.attempt,
											row.headSha,
										].join(" · "),
										row.summary,
										...(row.checks ?? []).map(
											(check) =>
												`${check.id} · ${termLabel(check.verdict)} · ${check.file}:${check.line} · ${check.evidence}`,
										),
										row.counterexample,
										row.failures?.join(" · "),
									]
										.filter(Boolean)
										.join("\n")}
								/>
							))}
						</RowList>
						<Stack align="start">
							<Button
								data-mm-evidence="attach"
								onClick={() =>
									onAttach({
										project,
										query: term,
										routing: result.routing,
										evidenceDigest: result.evidenceDigest,
										count: result.excerpt.length,
									})
								}
							>
								{ja ? "次の目標に添付" : "Attach to next goal"}
							</Button>
						</Stack>
						{result.rows.length > result.excerpt.length && (
							<strong>{ja ? "その他の結果（添付しません）" : "Other matches (excluded)"}</strong>
						)}
						{result.rows.slice(result.excerpt.length).map((row) => (
							<div className={styles.text} key={JSON.stringify([row.project, row.workflowId, row.runId])}>
								{[row.project, row.workflowId, row.taskId, row.runId, termLabel(row.outcome), row.summary].join(
									" · ",
								)}
							</div>
						))}
					</Stack>
				))}
		</>
	);
}
