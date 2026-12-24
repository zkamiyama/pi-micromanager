import { Button, Stack } from "@earendil-works/elanor-react";
import { PickRow, RowList, RowNote } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { AttemptChange, AttemptSettings, NodeScope } from "./node-api.ts";
import type { RoleSettings } from "./roles-api.ts";
import type { WorkspaceCall } from "./workspace-api.ts";

type Editor = { settings: AttemptSettings; catalog: RoleSettings; change: AttemptChange };
export function Attempt({
	scope,
	call,
	ja,
	enabled,
}: {
	scope: NodeScope;
	call: WorkspaceCall;
	ja: boolean;
	enabled: boolean;
}) {
	const [edit, set] = useState<Editor>();
	const [busy, wait] = useState(false);
	const [status, show] = useState("");
	const text = (en: string, jp: string) => (ja ? jp : en);
	const open = async () => {
		wait(true);
		show("");
		try {
			const [settings, catalog] = await Promise.all([
				call("node.attempt", { ...scope, change: null }),
				call("roles.list", { project: scope.project }),
			]);
			set({
				settings,
				catalog,
				change: {
					catalog: catalog.revision,
					version: settings.version,
					auto: settings.auto,
					implementer: settings.implementer.pending,
					qc: settings.qc.pending,
				},
			});
		} catch {
			show(text("Refresh the step and retry.", "ノードを更新してください。"));
		} finally {
			wait(false);
		}
	};
	if (!edit)
		return enabled || busy ? (
			<>
				<Button data-mm-attempt="open" density="compact" hierarchy="tertiary" disabled={busy} onClick={open}>
					{text("Next attempt", "次回の試行設定")}
				</Button>
				{status && <output>{status}</output>}
			</>
		) : null;
	const { catalog, settings, change } = edit;
	const choose = (patch: Partial<AttemptChange>) => set({ ...edit, change: { ...change, ...patch } });
	const save = async () => {
		wait(true);
		try {
			await call("node.attempt", { ...scope, change });
			show(text("Saved for this step.", "このノードに保存しました。"));
		} catch {
			show(
				text(
					"Save unconfirmed. Reopen and check the next attempt.",
					"保存を確認できません。開き直して設定と試行状況を確認してください。",
				),
			);
		} finally {
			wait(false);
			set(undefined);
		}
	};
	return (
		<Stack data-mm-attempt="editor" gap="small" align="stretch">
			<RowNote>
				{text(
					"Each override applies once, at the next start of that role. Active runs continue.",
					"各役割の次回起動に1回だけ適用します。実行中の処理は継続します。",
				)}
			</RowNote>
			{(["implementer", "qc"] as const).map((role) => {
				const { base } = settings[role];
				const next = change[role];
				const label = role === "qc" ? "QC" : text("Implementer", "実装");
				const levels = (index: number) => catalog.levels?.[index] ?? [];
				const options = catalog.models.flatMap((m, index) =>
					levels(index).length ? [{ value: String(index), label: `${m.provider} / ${m.model}` }] : [],
				);
				const baseIndex = catalog.models.findIndex((m) => m.provider === base.provider && m.model === base.model);
				const index = next?.index ?? baseIndex;
				const values = levels(index);
				const effective =
					role === "implementer" && change.auto && settings.failures
						? values[Math.min(values.length - 1, values.indexOf(base.effort ?? "low") + settings.failures)]
						: base.effort;
				return (
					<RowList key={role}>
						<PickRow
							data={{ "data-mm-next-model": role }}
							label={label}
							value={next ? String(index) : "base"}
							options={[{ value: "base", label: `${text("Use DAG", "DAG設定")} · ${base.model}` }, ...options]}
							onPick={
								busy
									? undefined
									: (v) => {
											const i = Number(v);
											const supported = levels(i);
											choose({
												[role]:
													v === "base"
														? null
														: {
																index: i,
																effort: supported.includes(base.effort ?? "low")
																	? (base.effort ?? "low")
																	: supported[0],
															},
											});
										}
							}
						/>
						{values.length > 0 && (
							<PickRow
								data={{ "data-mm-next-effort": role }}
								label={text("Effort", "推論強度")}
								value={next?.effort ?? "base"}
								options={[
									...(!next || index === baseIndex
										? [
												{
													value: "base",
													label: `${text("Use DAG", "DAG設定")} · ${effective ?? text("Default", "既定")}`,
												},
											]
										: []),
									...values.map((value) => ({ value, label: value })),
								]}
								onPick={
									busy ? undefined : (v) => choose({ [role]: v === "base" ? null : { index, effort: v } })
								}
							/>
						)}
					</RowList>
				);
			})}
			<Button
				hierarchy="secondary"
				data-mm-attempt="auto"
				aria-pressed={change.auto}
				disabled={busy || (!settings.canAuto && !change.auto)}
				onClick={() => choose({ auto: !change.auto })}
			>
				{text("Raise effort after QC failures", "QC連続失敗で実装の推論強度を上げる")} ·{" "}
				{change.auto ? "ON" : "OFF"}
			</Button>
			<RowNote>
				{text(
					"Stays on for this step until disabled. Manual settings take priority. Consecutive failures",
					"自動昇格はこのノードでオフにするまで継続し、手動指定を優先します。連続失敗数",
				)}{" "}
				· {settings.failures}
			</RowNote>
			<Stack direction="row" gap="small">
				<Button data-mm-attempt="save" disabled={busy} onClick={save}>
					{text("Save for this step", "このノードに保存")}
				</Button>
				<Button hierarchy="tertiary" disabled={busy} onClick={() => set(undefined)}>
					{text("Cancel", "キャンセル")}
				</Button>
			</Stack>
		</Stack>
	);
}

export function Proposal({
	scope,
	call,
	ja,
	direction,
	profile,
	investigations,
}: {
	scope: NodeScope;
	call: WorkspaceCall;
	ja: boolean;
	direction: string;
	profile: string;
	investigations: string[];
}) {
	const [status, set] = useState("");
	async function decide(approve: boolean) {
		set(ja ? "送信中" : "Sending");
		try {
			await call("node.rebuild", { ...scope, approve });
			set(
				approve
					? ja
						? "承認しました。DAGを再開してください。"
						: "Approved. Resume the workflow."
					: ja
						? "却下しました"
						: "Declined",
			);
		} catch {
			set(ja ? "結果を確認できません。更新してください。" : "Unconfirmed. Refresh this task.");
		}
	}
	return (
		<Stack>
			<strong>{ja ? "Supervisor の再構築案" : "Supervisor proposal"}</strong>
			<div>{direction}</div>
			<ol>
				{investigations.map((title, i) => (
					<li key={title + String(i)}>{title}</li>
				))}
			</ol>
			<div>
				{ja
					? "調査結果の統合後に実装を再試行し、QCで再検証します。"
					: "Synthesize findings, retry implementation and repeat QC."}
			</div>
			<strong>{profile}</strong>
			{status ? (
				<RowNote>{status}</RowNote>
			) : (
				<>
					<Button type="button" onClick={() => void decide(true)}>
						{ja ? "承認して組み直す" : "Approve rebuild"}
					</Button>
					<Button type="button" hierarchy="secondary" onClick={() => void decide(false)}>
						{ja ? "却下して停止を維持" : "Decline and stay paused"}
					</Button>
				</>
			)}
		</Stack>
	);
}
