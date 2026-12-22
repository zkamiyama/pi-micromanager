// The note draft stays in this page, scoped to its Studio and project. Never persist notes or searches in the browser.
import {
	Button,
	Card,
	Checkbox,
	Field,
	Form,
	Heading,
	Input,
	SelectionControlAndLabel,
	Stack,
	TextArea,
} from "@earendil-works/elanor-react";
import { ConfirmSheet, plugin, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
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
		<div className={styles.root}>
			<div key={JSON.stringify([instance, project])} className={styles.layout}>
				{project ? (
					<Memory instance={instance} project={project} call={call} ja={ja} />
				) : (
					<div>
						{ja ? "案件を選ぶと Home の長期記憶を管理できます。" : "Select a project to manage its Home memory."}
					</div>
				)}
				<Search project={project} projects={projects} call={call} ja={ja} onAttach={onAttach} />
			</div>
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
	const editor = useRef<HTMLTextAreaElement>(null);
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
	const draft = !!editing;
	const stale = !!(notes && editing && notes.revision !== editing.revision);
	const valid = !stale && text.trim() && text.length <= 360 && (saved || (notes && notes.items.length < 128));
	function edit(note?: Edit) {
		if (notes && note) {
			setEditing({
				revision: notes.revision,
				text: note.text,
				pin: "pinned" in note && note.pinned,
				...("id" in note ? { id: note.id } : { runId: note.runId }),
				...(note.source ? { source: note.source } : {}),
			});
			editor.current?.focus();
		} else {
			setEditing((current) => (current === editing ? undefined : current));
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

	return (
		<Stack gap="medium" align="stretch">
			<Stack direction="row" gap="auto" align="center" wrap="wrap">
				<Heading level={2} size={4}>
					{ja ? "Home の長期記憶" : "Home memory"} · <bdi>{project}</bdi>
				</Heading>
				<Button hierarchy="secondary" disabled={pending} onClick={() => void change("reload")}>
					{ja ? "再読み込み" : "Reload notes"}
				</Button>
			</Stack>
			<div className={styles.caption}>
				{ja
					? "この案件の Home に関連メモを最大6件送ります。機密情報を保存しないでください。"
					: "Home can receive up to six relevant notes for this project. Keep sensitive information out."}
			</div>
			{pending && <output>{ja ? "処理中…" : "Working…"}</output>}
			{message && <output>{message}</output>}
			{error && <div role="alert">{memoryError(error, ja)}</div>}
			{stale && (
				<div role="alert">
					{ja
						? "保存されたメモが変わりました。必要な下書きをコピーして編集を取り消し、最新のメモを確認してください。"
						: "Notes changed. Copy any draft you need, then cancel the edit and review the latest notes."}
				</div>
			)}
			{notes && (
				<>
					<Field.Root invalid={text.length > 360}>
						<Field.Label>
							{saved
								? ja
									? "メモを編集"
									: "Edit note"
								: editing?.runId
									? ja
										? "QC の教訓を確認"
										: "Review QC lesson"
									: ja
										? "新しいメモ"
										: "New note"}
						</Field.Label>
						<TextArea
							data-mm-memory="text"
							ref={editor}
							rows={3}
							value={text}
							onValueChange={(value) => update(value, pin)}
							disabled={pending}
							readOnly={stale}
						/>
						<Field.Description>
							{text.length}/360 · {notes.items.length}/128 {ja ? "件保存" : "saved"}
						</Field.Description>
					</Field.Root>
					{editing?.source && <div className={styles.caption}>{editing.source}</div>}
					<SelectionControlAndLabel
						control={
							<Checkbox.Root
								data-mm-memory="pin"
								checked={pin}
								disabled={pending || stale || (!pin && count >= 4 && !saved?.pinned)}
								onCheckedChange={(value) => update(text, value)}
							>
								<Checkbox.Indicator />
							</Checkbox.Root>
						}
					>
						{ja ? "常に Home に送信" : "Always include in Home"} · {count}/4
					</SelectionControlAndLabel>
					<Stack direction="row" gap="small" wrap="wrap">
						<Button data-mm-memory="save" disabled={!valid || pending} onClick={() => void change("save")}>
							{ja ? "メモを保存" : "Save note"}
						</Button>
						{draft && (
							<Button hierarchy="secondary" disabled={pending} onClick={() => edit()}>
								{ja ? "編集を取り消す" : "Cancel edit"}
							</Button>
						)}
					</Stack>
					<Field.Root invalid={question.length > 3000}>
						<Field.Label>{ja ? "Home に送るメモをローカルで確認" : "Preview Home notes locally"}</Field.Label>
						<TextArea
							data-mm-memory="query"
							rows={2}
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
					<Button
						hierarchy="secondary"
						data-mm-memory="preview"
						disabled={draft || pending || !question.trim() || question.length > 3000}
						onClick={() => void preview()}
					>
						{ja ? "プレビュー" : "Preview notes"}
					</Button>
					{recall && (
						<Card>
							<output data-mm-memory="hints" className={styles.text}>
								{recall.hints.map((h) => h.text).join("\n") ||
									(ja ? "該当するメモはありません。" : "No matching notes.")}
							</output>
						</Card>
					)}
					{[...notes.suggestions, ...notes.items].map((note) => {
						const existing = "id" in note;
						return (
							<Card key={existing ? note.id : note.runId}>
								<Stack align="stretch" gap="small">
									<div className={styles.caption}>
										{existing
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
											: `${ja ? "未保存の QC 候補" : "Suggested QC lesson"} · ${note.source}`}
									</div>
									<div className={styles.text}>{note.text}</div>
									<Stack direction="row" gap="small" wrap="wrap">
										<Button
											hierarchy="secondary"
											data-mm-memory={existing ? "edit" : "review"}
											disabled={draft || pending}
											onClick={() => edit(note)}
										>
											{existing ? (ja ? "編集" : "Edit") : ja ? "確認" : "Review"}
										</Button>
										{existing && (
											<Button
												hierarchy="secondary"
												semantic="negative"
												data-mm-memory="delete"
												disabled={draft || pending}
												onClick={() => setDeleting(note)}
											>
												{ja ? "削除" : "Delete"}
											</Button>
										)}
									</Stack>
								</Stack>
							</Card>
						);
					})}
				</>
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
		</Stack>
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
	return (
		<Stack align="stretch" gap="medium">
			<Heading level={2} size={4}>
				{ja ? "案件横断検索" : "Search across projects"} · {projects.length}
			</Heading>
			<div className={styles.caption}>
				{ja
					? "確定した QC 記録とテストの失敗をローカルで検索します。検索語はモデルに送信しません。"
					: "Search completed QC and failed checks locally. Search terms stay out of model requests."}
			</div>
			<Form onFormSubmit={() => void search()}>
				<Stack align="stretch" gap="small">
					<Field.Root invalid={term.length > 120}>
						<Field.Label>
							{ja ? "案件・ファイル・失敗内容・実行 ID" : "Project, file, failure or run ID"}
						</Field.Label>
						<Input
							data-mm-evidence="query"
							value={query}
							autoComplete="off"
							disabled={pending}
							onValueChange={(value) => {
								setQuery(value);
								setResult(undefined);
								setFailed(false);
							}}
						/>
						<Field.Description>{term.length}/120</Field.Description>
					</Field.Root>
					<Button type="submit" data-mm-evidence="search" disabled={!valid || pending}>
						{ja ? "検索" : "Search evidence"}
					</Button>
				</Stack>
			</Form>
			{pending && <output>{ja ? "検索中…" : "Searching…"}</output>}
			{failed && (
				<div role="alert">{ja ? "検索に失敗しました。再度お試しください。" : "Could not search. Try again."}</div>
			)}
			{result &&
				(!result.rows.length ? (
					<output>{ja ? "一致する記録はありません。" : "No matching evidence."}</output>
				) : (
					<>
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
						<div className={styles.caption}>
							{ja
								? "以下の抜粋だけを次の依頼に添付します。送信時に Home と、委任先の Planner に共有されます。"
								: "Only the excerpts below will be attached. Home and any delegated Planner receive them when you send the goal."}
						</div>
						{result.excerpt.map((row) => (
							<Card key={JSON.stringify([row.project, row.workflowId, row.runId])}>
								<Stack gap="small" align="stretch" className={styles.text}>
									<strong>{[row.project, row.workflowId, row.taskId, row.runId].join(" / ")}</strong>
									<div className={styles.caption}>
										{[row.kind, row.outcome, (ja ? "試行 " : "Attempt ") + row.attempt, row.headSha].join(
											" · ",
										)}
									</div>
									<div>{row.summary}</div>
									{row.checks?.map((check) => (
										<div key={check.id}>
											{check.id} · {check.verdict} · {check.file}:{check.line} · {check.evidence}
										</div>
									))}
									{row.counterexample && <div>{row.counterexample}</div>}
									{row.failures?.length ? <div>{row.failures.join(" · ")}</div> : null}
								</Stack>
							</Card>
						))}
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
						{result.rows.length > result.excerpt.length && (
							<strong>{ja ? "その他の一致（添付対象外）" : "Other matches, excluded from attachment"}</strong>
						)}
						{result.rows.slice(result.excerpt.length).map((row) => (
							<div className={styles.text} key={JSON.stringify([row.project, row.workflowId, row.runId])}>
								{[row.project, row.workflowId, row.taskId, row.runId, row.outcome, row.summary].join(" · ")}
							</div>
						))}
					</>
				))}
		</Stack>
	);
}
