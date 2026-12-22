// Per-scope edits stay in Roam's page state. Only Studio owns the catalog, credentials and policy.
import { Button, Dropdown, Heading, Notice, Stack } from "@earendil-works/elanor-react";
import { ConfirmSheet, plugin, usePageSlot, usePopup } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import { mmPlugin } from "./plugin.ts";
import styles from "./roles.module.css";
import { type Conflict, type Role, type RoleSettings, roleNames, type Selection } from "./roles-api.ts";
import type { WorkspaceCall } from "./workspace-api.ts";

type Props = { project: string; instance: string; call: WorkspaceCall; ja: boolean };
type Edit = { revision: string; roles: Selection };
const edits = plugin(mmPlugin.name).pageSlot<Edit | undefined>("role-edits", { initial: undefined });
const labels = {
	home: ["Home", "相談窓口（Home）"],
	planner: ["Planner", "計画（Planner）"],
	implementer: ["Implementer", "実装"],
	qc: ["Quality check", "品質確認（QC）"],
	architect: ["Architect", "設計"],
	supervisor: ["DAG supervisor", "DAG 監督"],
};
const issues = {
	qc: ["Choose different models for Implementer and QC.", "実装と QC には別のモデルを選んでください。"],
	architect: [
		"Choose an Architect different from QC or turn off supervision.",
		"設計と QC に別のモデルを選ぶか、DAG 監督をオフにしてください。",
	],
	unassigned: [
		"Set an Architect for this project or turn off supervision.",
		"この案件の設計モデルを指定するか、DAG 監督をオフにしてください。",
	],
	supervisor: ["Cascade requires a DAG supervisor.", "Cascade には DAG 監督が必要です。"],
};

function name(settings: RoleSettings, role: Role, value: number | null, ja: boolean) {
	if (value === null) return role === "home" ? (ja ? "計画と共用" : "Share with Planner") : ja ? "オフ" : "Off";
	const { provider, model } = settings.models[value];
	const duplicate = settings.models.some((m, i) => i !== value && m.provider === provider && m.model === model);
	return `${provider} / ${model}${duplicate ? ` · #${value + 1}` : ""}`;
}

function Choice({
	settings,
	role,
	value,
	ja,
	disabled,
	pick,
}: {
	settings: RoleSettings;
	role: Role;
	value: number | null;
	ja: boolean;
	disabled: boolean;
	pick: (index: number | null) => void;
}) {
	const popup = usePopup();
	const label = labels[role][Number(ja)];
	const items = settings.models.flatMap((model, index) =>
		model.provider === "agy" && role !== "implementer" && role !== "qc"
			? []
			: [{ value: String(index), label: name(settings, role, index, ja) }],
	);
	if (role === "home" || role === "supervisor") items.unshift({ value: "off", label: name(settings, role, null, ja) });
	return (
		<Stack gap="xSmall" align="stretch">
			<strong>{label}</strong>
			<Dropdown.Root
				items={items}
				value={String(value ?? "off")}
				disabled={disabled}
				open={popup.open}
				onOpenChange={popup.onOpenChange}
				onValueChange={(next) => {
					if (next !== null) pick(next === "off" ? null : Number(next));
				}}
			>
				<Dropdown.Trigger aria-label={label} data-mm-role={role} className={styles.picker}>
					<Dropdown.Value />
					<Dropdown.Icon />
				</Dropdown.Trigger>
				<Dropdown.Portal>
					<Dropdown.Positioner>
						<Dropdown.Popup>
							<Dropdown.List>
								{items.map((item) => (
									<Dropdown.Item
										value={item.value}
										key={item.value}
										data-mm-role-option={`${role}-${item.value}`}
									>
										<Dropdown.ItemText>{item.label}</Dropdown.ItemText>
										<Dropdown.ItemIndicator />
									</Dropdown.Item>
								))}
							</Dropdown.List>
						</Dropdown.Popup>
					</Dropdown.Positioner>
				</Dropdown.Portal>
			</Dropdown.Root>
		</Stack>
	);
}

export function Roles(props: Props) {
	const [visit, reload] = useState(0);
	return (
		<RoleEditor
			key={JSON.stringify([props.instance, props.project, visit])}
			{...props}
			onReload={() => reload((n) => n + 1)}
		/>
	);
}

function RoleEditor({ project, instance, call, ja, onReload }: Props & { onReload: () => void }) {
	const text = (en: string, jp: string) => (ja ? jp : en);
	const [edit, change] = usePageSlot(edits, JSON.stringify([instance, project]));
	const [current, setCurrent] = useState<RoleSettings>();
	const [check, setCheck] = useState<{ edit: Edit; conflict: Conflict | null }>();
	const [failed, setFailed] = useState(false);

	const [review, ask] = useState<"save" | "reset">();
	const [result, show] = useState<"saving" | "saved" | "reset" | "unknown">();
	const writing = useRef(false);
	useEffect(() => {
		let here = true;
		call("roles.list", { project }).then(
			(data) => {
				if (here) setCurrent(data);
			},
			() => {
				if (here) setFailed(true);
			},
		);
		return () => {
			here = false;
		};
	}, [call, project]);
	const stale = !!(edit && current && edit.revision !== current.revision);
	useEffect(() => {
		if (!current || !edit || stale) return;
		let here = true;
		call("roles.check", { project, ...edit }).then(
			({ conflict }) => {
				if (here) setCheck({ edit, conflict });
			},
			() => {
				if (here) setFailed(true);
			},
		);
		return () => {
			here = false;
		};
	}, [call, project, edit, current, stale]);

	const save = text("Save roles", "担当を保存");
	const reset = text("Reset roles", "担当をリセット");
	const scope = project || text("Workspace defaults", "共通設定");
	const saving = result === "saving";
	const unknown = result === "unknown";
	const reloadButton = (
		<Button hierarchy="secondary" onClick={onReload}>
			{text("Reload settings", "設定を再読込")}
		</Button>
	);
	if (failed || unknown)
		return (
			<Stack gap="medium">
				<div role="alert">
					{unknown
						? text(
								"Save not confirmed. Reload before trying again.",
								"保存結果を確認できません。再試行の前に再読込してください。",
							)
						: text(
								"Settings may have changed. Reload to review them.",
								"設定が変わった可能性があります。再読込して確認してください。",
							)}
				</div>
				{reloadButton}
			</Stack>
		);
	if (!current) return <output>{text("Loading role models…", "モデル設定を読み込み中…")}</output>;
	const roles = (stale ? undefined : edit?.roles) ?? current.roles;
	const policy = edit && check?.edit === edit ? check : undefined;
	const conflict = policy?.conflict;
	const canSave = !!policy && !conflict && !stale && !saving;
	const pick = (role: Role, index: number | null) => {
		const next = { ...roles, [role]: index };
		change(
			roleNames.some((key) => next[key] !== current.roles[key])
				? { revision: current.revision, roles: next }
				: undefined,
		);
		show(undefined);
	};
	const confirm = async () => {
		if (!review || writing.current || stale || (review === "save" && !canSave)) return;
		writing.current = true;
		show("saving");
		try {
			const settings = await call("roles.save", {
				project,
				roles: review === "reset" ? null : roles,
				revision: current.revision,
			});
			change((before) => (before === edit ? undefined : before));
			setCurrent(settings);
			show(review === "reset" ? "reset" : "saved");
		} catch {
			show("unknown");
		} finally {
			ask(undefined);
			writing.current = false;
		}
	};
	const configured = current.projectRoles.map((role) => labels[role][Number(ja)]).join(ja ? "、" : ", ");
	const origin = project
		? configured
			? text(
					`Project configuration sets ${configured}. Other roles inherit defaults.`,
					`案件の設定で ${configured} を指定し、残りは共通設定を引き継ぎます。`,
				)
			: text("Inherits workspace defaults.", "共通設定を引き継ぎます。")
		: text("Uses the original workspace configuration.", "元のワークスペース設定を使います。");
	const effect = project
		? text("Saving pins all six roles to this project.", "保存すると、この案件の全 6 役を固定します。")
		: text("Changes affect all projects that inherit these roles.", "この設定を引き継ぐすべての案件に反映されます。");
	return (
		<Stack gap="large" align="stretch" data-mm-roles="ready">
			<Stack gap="small" align="stretch">
				<Heading level={2} size={3}>
					{text("Role models", "役割別モデル")} · <bdi>{scope}</bdi>
				</Heading>
				<span>
					{current.overridden
						? project
							? text("All roles are pinned to this project.", "この案件ではすべての担当を固定しています。")
							: text("Using saved workspace defaults.", "保存済みの共通設定を使います。")
						: origin}
				</span>
				<span className={styles.hint}>
					{text(
						"Choose from Studio's catalog. Existing workflows keep their models.",
						"Studio の登録モデルから選択します。既存のワークフローのモデルは変わりません。",
					)}
				</span>
			</Stack>
			<div className={styles.grid}>
				{roleNames.map((role) => (
					<Choice
						key={role}
						role={role}
						value={roles[role]}
						settings={current}
						disabled={saving || stale}
						ja={ja}
						pick={(index) => pick(role, index)}
					/>
				))}
			</div>
			{stale ? (
				<div role="alert">
					{text(
						"Saved settings changed. The current choices are shown. Discard the old edits before editing again.",
						"保存済みの設定が変わりました。最新の設定を確認し、古い編集内容を破棄してください。",
					)}
				</div>
			) : conflict ? (
				<Notice.Root semantic="warning" role="alert">
					<Notice.Icon />
					<Notice.Title>
						{conflict.project && <bdi>{conflict.project} · </bdi>}
						{issues[conflict.issue][Number(ja)]}
					</Notice.Title>
				</Notice.Root>
			) : saving ? (
				<output>
					{text(
						"Saving… Leaving this view does not cancel the save.",
						"保存中… この画面を離れても保存処理は続きます。",
					)}
				</output>
			) : edit ? (
				<output>{canSave ? effect : text("Checking model policy…", "モデルの制約を確認中…")}</output>
			) : (
				result && (
					<output data-mm-roles-saved={result}>
						{result === "reset"
							? text("Roles reset.", "担当をリセットしました。")
							: text("Saved for future work.", "今後の作業用に保存しました。")}
					</output>
				)
			)}
			<Stack direction="row" gap="small" wrap="wrap">
				<Button disabled={!canSave} data-mm-roles-save="" onClick={() => ask("save")}>
					{save}
				</Button>
				{edit && (
					<Button disabled={saving} hierarchy="secondary" onClick={() => change(undefined)}>
						{text("Discard changes", "変更を破棄")}
					</Button>
				)}
				{current.overridden && (
					<Button
						disabled={saving || stale}
						hierarchy="secondary"
						data-mm-roles-reset=""
						onClick={() => ask("reset")}
					>
						{reset}
					</Button>
				)}
			</Stack>
			{review && (
				<ConfirmSheet
					title={review === "reset" ? reset : save}
					act={review === "reset" ? reset : save}
					text={
						review === "reset"
							? text(
									`Restore the original settings and discard any edits? ${origin}`,
									`未保存の編集を破棄し、元の設定に戻しますか？ ${origin}`,
								)
							: text(
									`${effect} Requests may go to different providers and incur additional charges.`,
									`${effect} 情報の送信先が変わり、追加料金が発生する場合があります。`,
								)
					}
					danger={review === "reset"}
					onConfirm={confirm}
					onClose={() => ask(undefined)}
				>
					<Stack gap="small" align="stretch" className={styles.review}>
						<strong>{scope}</strong>
						{review === "save" &&
							roleNames.map((role) => (
								<div key={role}>
									<strong>{labels[role][Number(ja)]}</strong> · {name(current, role, roles[role], ja)}
								</div>
							))}
						{review === "save" && roles.home !== null && (
							<div>
								{text(
									"Home can share requests and attached evidence with a separate Planner.",
									"Home が別の Planner に依頼と添付した資料を渡す場合があります。",
								)}
							</div>
						)}
					</Stack>
				</ConfirmSheet>
			)}
		</Stack>
	);
}
