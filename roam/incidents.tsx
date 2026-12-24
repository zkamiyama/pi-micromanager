import { Button, Field, Stack, TextArea } from "@earendil-works/elanor-react";
import { SheetFrame, useSheet } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import styles from "./incidents.module.css";
import type { Chain } from "./node-api.ts";
import type { WorkspaceCall } from "./workspace-api.ts";
import { useWorkspaceWrite } from "./write.ts";

const labels: Record<string, [string, string]> = {
	error: ["Error", "エラー"],
	tool: ["Tool failed", "ツール失敗"],
	recovered: ["Auto-recovered · identical retry succeeded", "自動復旧 · 同一操作の再試行に成功"],
	stall: ["Stalled", "停滞"],
	reminder: ["Reminder", "リマインダー"],
	nudge: ["Reminder queued", "督促を予約"],
	review: ["Review requested", "レビュー依頼"],
	advise: ["Advice recorded", "助言を記録"],
	wait: ["Observing", "経過観察"],
	failed: ["Review failed", "レビュー失敗"],
	pause: ["Pause requested", "停止判断"],
	progress: ["Activity confirmed", "活動再開を確認"],
	stale: ["Review superseded", "レビュー失効"],
	recovery: ["Escalated to owner", "人に対応を依頼"],
	intervention: ["Intervention requested", "人の介入を要請"],
	permission: ["Approval requested", "承認依頼"],
	clarification: ["Question for owner", "人に確認依頼"],
	compare: ["Comparison requested", "比較を依頼"],
	paused: ["Paused", "一時停止"],
	decision: ["Response accepted", "対処を受付"],
	resume: ["Owner resumed after review", "レビュー後に再開"],
	started: ["Scheduling resumed", "スケジュール再開"],
	enabled: ["Scheduling enabled", "スケジュール有効化"],
	current: ["Current", "現在の用件"],
	approved: ["Approved", "承認"],
	rejected: ["Rejected", "却下"],
	clarify: ["Answered", "回答済み"],
};
interface Props {
	project: string;
	workflowId: string;
	instance: string;
	call: WorkspaceCall;
	ja: boolean;
}
export function Incidents(props: Props) {
	const sheet = useSheet();
	const title = props.ja ? "インシデント履歴" : "Incident history";
	return (
		<>
			<Button hierarchy="tertiary" data-mm-history="open" onClick={() => sheet.open("incidents")}>
				{title}
			</Button>
			{sheet.isOpen("incidents") && (
				<SheetFrame title={title} onClose={sheet.close}>
					<History key={JSON.stringify([props.instance, props.project, props.workflowId])} {...props} />
				</SheetFrame>
			)}
		</>
	);
}
function History({ project, workflowId, instance, call, ja }: Props) {
	const [run, filter] = useState("");
	const page = (before: string) => refresh({ before });
	const [position, refresh] = useState({ before: "" });
	const [result, show] = useState<{ items: Chain[]; more: boolean }>();
	const [error, fail] = useState(false);
	const [note, edit] = useState("");
	const [busy, saving] = useState(false);
	const [message, tell] = useState("");
	const lock = useWorkspaceWrite(instance, project, "notes");
	const name = (s: string) => (Object.hasOwn(labels, s) ? (labels[s]?.[ja ? 1 : 0] ?? s) : s);
	const stepName = (s: Chain["steps"][number]) =>
		[name(s.event), s.detail === "resume" ? (ja ? "再開を選択" : "Resume requested") : name(s.detail)]
			.filter(Boolean)
			.join(" · ");
	useEffect(() => {
		let active = true;
		fail(false);
		show(undefined);
		void call("node.timeline", { project, workflowId, before: position.before, run }).then(
			(value) => {
				if (active) show(value);
			},
			() => {
				if (active) fail(true);
			},
		);
		return () => {
			active = false;
		};
	}, [project, workflowId, position, run, call]);
	async function save() {
		if (!lock.begin()) return;
		saving(true);
		try {
			const current = await call("knowledge.list", { project });
			const text = note.trim();
			if (!current.items.some((x) => x.text === text))
				await call("knowledge.save", { project, revision: current.revision, text, pinned: false });
			tell(ja ? "プロジェクトメモに保存済み" : "Saved in project notes");
			edit("");
		} catch {
			tell(ja ? "保存を確認できません。メモを確認してください" : "Save unconfirmed. Check project notes.");
		} finally {
			lock.end();
			saving(false);
		}
	}
	return (
		<Stack align="stretch" gap="medium" className={styles.history}>
			<Stack direction="row" wrap="wrap" align="center" gap="small">
				<strong>
					{project} / {workflowId}
				</strong>
				<Button
					hierarchy="tertiary"
					onClick={() => {
						page("");
					}}
				>
					{ja ? "最新に更新" : "Refresh"}
				</Button>
				{run && (
					<Button
						hierarchy="secondary"
						onClick={() => {
							filter("");
							page("");
						}}
					>
						{ja ? "全実行に戻る" : "All runs"}
					</Button>
				)}
			</Stack>
			<small>
				{ja
					? "矢印は記録で確認できた因果関係です。同じ実行でも根拠がなければ別々に表示します。"
					: "Arrows indicate verified links. Unlinked events stay separate even within a run."}
			</small>
			{message && <output>{message}</output>}
			{note !== "" && (
				<Stack gap="small" align="stretch">
					<Field.Root>
						<Field.Label>
							{ja ? "今後の計画で参照するプロジェクトメモ" : "Project note for future planning"}
						</Field.Label>
						<TextArea rows={4} value={note} disabled={busy} onValueChange={edit} />
						<Field.Description>{note.length}/360</Field.Description>
					</Field.Root>
					<Button disabled={busy || lock.waiting || !note.trim() || note.length > 360} onClick={save}>
						{ja ? "メモに保存" : "Save note"}
					</Button>
					<Button hierarchy="tertiary" disabled={busy} onClick={() => edit("")}>
						{ja ? "キャンセル" : "Cancel"}
					</Button>
				</Stack>
			)}
			{error
				? ja
					? "取得できません。更新してください"
					: "Could not load. Refresh to retry."
				: !result
					? ja
						? "読込中…"
						: "Loading…"
					: !result.items.length
						? ja
							? "記録なし"
							: "No incidents"
						: null}
			{result?.items.map((item) => (
				<section className={styles.chain} key={item.id} data-mm-chain={item.id}>
					<small>
						{item.task || workflowId} {item.run && ` / ${item.run}`} · #{item.id.slice(0, 8)}
					</small>
					<ol>
						{item.steps.map((s, i) => (
							<li key={[s.at, s.event, i].join("-")}>
								<strong>
									{s.parent && `#${s.parent} → `}
									{stepName(s)}
								</strong>
								<time>{new Date(s.at).toLocaleString(ja ? "ja-JP" : "en-GB")}</time>
							</li>
						))}
					</ol>
					<Stack direction="row" wrap="wrap" gap="small">
						{item.ref && !run && (
							<Button
								hierarchy="tertiary"
								onClick={() => {
									filter(item.ref);
									page("");
								}}
							>
								{ja ? "同じ実行" : "Same run"}
							</Button>
						)}
						<Button
							hierarchy="tertiary"
							disabled={busy || !!note}
							onClick={() => {
								tell("");
								edit(
									`${workflowId} / ${item.task} #${item.id} · ${item.steps.map(stepName).join(" → ")}`.slice(
										0,
										360,
									),
								);
							}}
						>
							{ja ? "メモを作成" : "Draft note"}
						</Button>
					</Stack>
				</section>
			))}
			{result?.more && (
				<Button hierarchy="secondary" onClick={() => page(result.items.at(-1)?.id ?? "")}>
					{ja ? "さらに過去へ" : "Older incidents"}
				</Button>
			)}
		</Stack>
	);
}
