import { Button, Stack } from "@earendil-works/elanor-react";
import { ConfirmSheet, PickRow, RowList, RowNote } from "@earendil-works/pi-roam/v1/web";
import { useRef, useState } from "react";
import type { AttemptLimit, WorkspaceCall } from "./workspace-api.ts";

type Props = { project: string; ja: boolean; call: WorkspaceCall };

export function AttemptLimitEditor({ project, call, ja }: Props) {
	const [current, setCurrent] = useState<AttemptLimit>();
	const [selected, select] = useState<number | null>(null);
	const [review, confirm] = useState(false);
	const [state, show] = useState<"idle" | "loading" | "saving" | "saved" | "unknown">("idle");
	const pending = useRef(false);
	const text = (en: string, jp: string) => (ja ? jp : en);
	const busy = state === "loading" || state === "saving";
	const count = selected ?? current?.inherited;
	const choice = current?.choices.find((c) => c.attempts === count);
	const before = current?.limit ?? current?.inherited;
	const effect =
		choice &&
		text(
			`Up to ${choice.qcRounds} QC rounds per step. ${choice.stop ? `Cascade review stops automatic retries after ${choice.stop} unsuccessful attempts.` : "No cascade stop."}`,
			`QCは工程ごとに最大${choice.qcRounds}回。${choice.stop ? `${choice.stop}回未達で自動再試行を停止し、確認を求めます。` : "段階的な再試行停止はありません。"}`,
		);

	async function update(save: boolean) {
		if (pending.current || (save && (!current || !choice || selected === current.limit))) return;
		pending.current = true;
		confirm(false);
		show(save ? "saving" : "loading");
		try {
			const value =
				save && current
					? await call("attempts.set", { project, version: current.version, limit: selected })
					: await call("attempts.get", { project });
			if (value.project !== project || (save && value.limit !== selected)) throw Error();
			setCurrent(value);
			select(value.limit);
			show(save ? "saved" : "idle");
		} catch {
			setCurrent(undefined);
			show("unknown");
		} finally {
			pending.current = false;
		}
	}
	return (
		<details
			onToggle={(e) => {
				if (e.currentTarget.open && !current && state === "idle") void update(false);
			}}
		>
			<summary>{text("Implementation attempt limit", "実装の試行回数上限")}</summary>
			<Stack gap="small" align="stretch">
				<RowNote>
					{text(
						"Per step, including the first attempt. Only new DAGs use this limit. Existing DAGs and pauses do not change.",
						"初回を含む工程ごとの上限です。新規DAGのみに適用し、既存のDAGや一時停止状態は変更しません。",
					)}
				</RowNote>
				{current && choice && (
					<>
						<RowList>
							<PickRow
								label={text("Attempts per step", "工程ごとの試行回数")}
								value={selected === null ? "default" : String(selected)}
								options={[
									{
										value: "default",
										label: text(`Default (${current.inherited})`, `既定（${current.inherited}回）`),
									},
									...current.choices.map(({ attempts }) => ({
										value: String(attempts),
										label: text(String(attempts), `${attempts}回`),
									})),
								]}
								onPick={
									busy
										? undefined
										: (v) => {
												show("idle");
												select(v === "default" ? null : Number(v));
											}
								}
							/>
						</RowList>
						<RowNote>{effect}</RowNote>
						<Button disabled={busy || current.limit === selected} onClick={() => confirm(true)}>
							{text("Review limit", "上限の変更を確認")}
						</Button>
						{review && (
							<ConfirmSheet
								title={text("Change the attempt limit?", "試行回数の上限を変更しますか？")}
								act={
									selected === null ? text("Restore default", "既定に戻す") : text("Save limit", "上限を保存")
								}
								text={text(
									"New DAGs only. More attempts can increase model charges.",
									"新規DAGのみが対象です。試行回数を増やすとモデルの利用料金が増える場合があります。",
								)}
								onClose={() => confirm(false)}
								onConfirm={() => update(true)}
							>
								<strong>
									{project} · {before} → {count}
								</strong>
								<RowNote>{effect}</RowNote>
							</ConfirmSheet>
						)}
					</>
				)}
				{busy && <output>{text("Updating…", "更新中…")}</output>}
				{state === "saved" && <output>{text("Limit saved for new DAGs.", "新規DAGの上限を保存しました。")}</output>}
				{state === "unknown" && (
					<>
						<RowNote>
							{text(
								"Limit unconfirmed. Reload before editing.",
								"上限を確認できません。再読み込みしてください。",
							)}
						</RowNote>
						<Button onClick={() => void update(false)}>{text("Reload limit", "上限を再読み込み")}</Button>
					</>
				)}
			</Stack>
		</details>
	);
}
