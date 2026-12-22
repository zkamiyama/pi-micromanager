// The note draft stays in this page, scoped to its Studio and project. Never persist notes or searches in the browser.
import { Button, Field, Form, IconButton, Search as SearchBox, Stack, TextArea } from "@earendil-works/elanor-react";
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
	TextRow,
	usePageSlot,
	useSheet,
	VisibilityIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import styles from "./knowledge.module.css";
import type { Evidence, Notes, Recall, SearchResults } from "./knowledge-api.ts";
import { mmPlugin } from "./plugin.ts";
import type { WorkspaceCall } from "./workspace-api.ts";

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
					<RowHeading>{ja ? "Home の長期記憶" : "Home memory"}</RowHeading>
					<RowNote>
						{ja ? "案件を選ぶと Home の長期記憶を管理できます。" : "Select a project to manage its Home memory."}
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

function mode(search: Notes["search"], ja: boolean) {
	if (search === "local") return ja ? "キーワードと意味で検索" : "Word and semantic search";
	if (search === "unavailable")
		return ja ? "現在はキーワードのみで検索" : "Using word matches while semantic search is unavailable";
	return ja ? "キーワードで検索" : "Word matching";
}

function memoryError(error: Error, ja: boolean) {
	const reason = error.message;
	switch (reason) {
		case "Review the current QC candidates":
			return ja ? "QC の候補が変更されました。再読み込みして内容を確認してください。" : reason;
		case "Up to four pinned notes":
			return ja ? "固定できるメモは4件までです。" : reason;
		case "Note already saved":
			return ja ? "同じメモが保存されています。" : "This note is already saved.";
		case "Use 1–360 characters without sensitive data":
			return ja ? "機密情報を含まないメモを入力してください。" : "Remove sensitive information from the note.";
		case "Memory changed. Reload and review the current notes.":
			return ja ? "別の画面で記憶が変更されました。メモを再読み込みしてください。" : reason;
		default:
			return ja
				? "結果を確認できません。再読み込みして最新のメモを確認してください。"
				: "Could not confirm the result. Reload to check the current notes.";
	}
}

function Memory({ instance, project, call, ja }: MemoryProps) {
	const [notes, setNotes] = useState<Notes>();
	const [editing, setEditing] = usePageSlot(drafts, JSON.stringify([instance, project]));
	const { text = "", pin = false } = editing ?? {};
	const [question, setQuestion] = useState("");
	const [recall, setRecall] = useState<Recall>();
	const [pending, setPending] = useState(true);
	const [deleting, setDeleting] = useState<Note>();
	const [message, setMessage] = useState("");
	const [error, setError] = useState<Error>();
	const sheet = useSheet();
	const [initialCall] = useState(() => call);
	useEffect(() => {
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
	}, [initialCall, project]);

	const count = notes?.items.filter((note) => note.pinned).length ?? 0;
	const saved = notes?.items.find((note) => note.id === editing?.id);
	const stale = !!(notes && editing && notes.revision !== editing.revision);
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
		setMessage("");
		setError(undefined);
	}

	function update(text: string, pin: boolean) {
		if (!notes || stale) return;
		setEditing(
			text || pin || editing?.id || editing?.runId ? { revision: notes.revision, ...editing, text, pin } : undefined,
		);
		setRecall(undefined);
	}

	async function change(action: "save" | "forget" | "reload") {
		if (pending) return;
		setPending(true);
		setMessage("");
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
				if (!valid) return;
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
			setMessage(
				action === "save" ? (ja ? "保存しました。" : "Note saved.") : ja ? "削除しました。" : "Note deleted.",
			);
		} catch (e) {
			setError(e instanceof Error ? e : Error());
		} finally {
			setDeleting(undefined);
			setPending(false);
		}
	}

	async function preview() {
		if (!notes || !question.trim() || question.length > 3000 || pending || draft) return;
		setPending(true);
		setError(undefined);
		setMessage("");
		setRecall(undefined);
		try {
			setRecall(await call("knowledge.preview", { project, revision: notes.revision, text: question }));
		} catch (e) {
			setError(e instanceof Error ? e : Error());
		} finally {
			setPending(false);
		}
	}

	const title = editing?.id
		? ja
			? "メモを編集"
			: "Edit note"
		: editing?.runId
			? ja
				? "QC の教訓を確認"
				: "Review QC lesson"
			: ja
				? "新しいメモ"
				: "New note";
	const previewName = ja ? "Home に送るメモをローカルで確認" : "Preview Home notes locally";
	const status = (
		<>
			{pending && <output>{ja ? "処理中…" : "Working…"}</output>}
			{error && <ErrorLine text={memoryError(error, ja)} />}
			{stale && (
				<ErrorLine
					text={
						ja
							? "保存されたメモが変わりました。必要な下書きをコピーして編集を取り消し、最新のメモを確認してください。"
							: "Notes changed. Copy any draft you need, then cancel the edit and review the latest notes."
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
		? "この案件の Home に関連メモを最大6件送ります。機密情報を保存しないでください。"
		: "Home can receive up to six relevant notes for this project. Keep sensitive information out.";
	return (
		<>
			<RowHeading>
				{ja ? "Home の長期記憶" : "Home memory"} · <bdi>{project}</bdi>
				{notes && ` · ${notes.items.length}/128`}
			</RowHeading>
			{notes && (
				<RowList>
					<ActionRow
						Icon={draft ? EditIcon : AddIcon}
						data={{ "data-mm-memory": "add" }}
						label={draft ? (ja ? "下書きを続ける" : "Continue draft") : ja ? "新しいメモ" : "New note"}
						disabled={pending}
						onChoose={() => {
							setMessage("");
							if (!draft) setEditing(undefined);
							sheet.open("edit");
						}}
					/>
					<ActionRow
						Icon={VisibilityIcon}
						data={{ "data-mm-memory": "recall" }}
						label={ja ? "送信するメモを確認" : "Preview Home notes"}
						plain
						disabled={pending || draft}
						onChoose={() => {
							setMessage("");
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
							: `${ja ? "未保存の QC 候補" : "Suggested QC lesson"} · ${note.source}`;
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
			{message && <output>{message}</output>}
			{!editorOpen && !previewOpen && status}
			{notes && editorOpen && (
				<SheetFrame
					title={title}
					onClose={() => {
						if (!draft) setEditing(undefined);
						sheet.close();
					}}
				>
					<Stack align="stretch" gap="medium">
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
								label={`${ja ? "常に Home に送信" : "Always include in Home"} · ${count}/4`}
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
										: "Remove a note before adding another. This project has 128 notes."
								}
							/>
						)}
						<Stack direction="row" gap="auto" wrap="wrap">
							<Button hierarchy="tertiary" disabled={pending} onClick={() => edit()}>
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
					<Stack align="stretch" gap="medium">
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
						<Stack direction="row" gap="auto">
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
							? "今後の検索対象から除外します。既存の会話には残ることがあります。"
							: "This removes it from future retrieval. Previous conversations may still contain it."
					}
					act={ja ? "削除" : "Delete"}
					onClose={() => setDeleting(undefined)}
					onConfirm={() => change("forget")}
				>
					<strong>{project}</strong>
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
					? "確定した QC 記録とテストの失敗をローカルで検索します。検索語はモデルに送信しません。"
					: "Search completed QC and failed checks locally. Search terms stay out of model requests."}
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
								? "以下の抜粋だけを次の依頼に添付します。送信時に Home と、委任先の Planner に共有されます。"
								: "Only the excerpts below will be attached. Home and any delegated Planner receive them when you send the goal."}
						</RowNote>
						<RowList>
							{result.excerpt.map((row) => (
								<TextRow
									key={JSON.stringify([row.project, row.workflowId, row.runId])}
									whole
									empty=""
									text={[
										[row.project, row.workflowId, row.taskId, row.runId].join(" / "),
										[row.kind, row.outcome, (ja ? "試行 " : "Attempt ") + row.attempt, row.headSha].join(
											" · ",
										),
										row.summary,
										...(row.checks ?? []).map(
											(check) =>
												`${check.id} · ${check.verdict} · ${check.file}:${check.line} · ${check.evidence}`,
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
							<strong>{ja ? "その他の一致（添付対象外）" : "Other matches, excluded from attachment"}</strong>
						)}
						{result.rows.slice(result.excerpt.length).map((row) => (
							<div className={styles.text} key={JSON.stringify([row.project, row.workflowId, row.runId])}>
								{[row.project, row.workflowId, row.taskId, row.runId, row.outcome, row.summary].join(" · ")}
							</div>
						))}
					</Stack>
				))}
		</>
	);
}
