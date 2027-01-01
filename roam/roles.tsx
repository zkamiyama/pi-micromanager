// Per-scope edits stay in Roam's page state. Only Studio owns the catalog, credentials and policy.
import { Button, Notice, Stack } from "@earendil-works/elanor-react";
import {
	ConfirmSheet,
	PickRow,
	plugin,
	RowHeading,
	RowList,
	RowNote,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { AttemptLimitEditor } from "./attempt-limit.tsx";
import { mmPlugin } from "./plugin.ts";
import { RepositoryEditor } from "./repository.tsx";
import styles from "./roles.module.css";
import { type Conflict, type Efforts, type Role, type RoleSettings, roleNames, type Selection } from "./roles-api.ts";
import type { WorkspaceCall } from "./workspace-api.ts";
import { useWorkspaceWrite } from "./write.ts";

type Props = { project: string; instance: string; call: WorkspaceCall; ja: boolean };
type Edit = { efforts?: Efforts; revision: string; roles: Selection };
const edits = plugin(mmPlugin.name).pageSlot<Edit | undefined>("role-edits", { initial: undefined });
const labels = {
	home: ["Home", "Home（相談）"],
	planner: ["Planner", "Planner（計画）"],
	implementer: ["Implementer", "実装"],
	qc: ["QC", "品質確認（QC）"],
	architect: ["Architect", "設計"],
	supervisor: ["Task supervisor", "タスクの監督"],
};
const issues = {
	qc: ["Choose different models for Implementer and QC.", "実装と QC には別のモデルを選んでください。"],
	unassigned: [
		"Set an Architect for this project or turn off supervision.",
		"この案件の設計モデルを指定するか、タスクの監督をオフにしてください。",
	],
	supervisor: ["Cascade requires a task supervisor.", "Cascade にはタスクの監督が必要です。"],
};

function name(settings: RoleSettings, role: Role, value: number | null, ja: boolean) {
	if (value === null) return role === "home" ? (ja ? "Planner と同じ" : "Same as Planner") : ja ? "オフ" : "Off";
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
	const label = labels[role][Number(ja)];
	const choices: { value: string; label: string; index: number | null }[] = settings.models.flatMap((model, index) =>
		model.provider === "agy" && role !== "implementer" && role !== "qc"
			? []
			: [{ value: `${role}-${index}`, label: name(settings, role, index, ja), index }],
	);
	if (role === "home" || role === "supervisor")
		choices.unshift({ value: `${role}-off`, label: name(settings, role, null, ja), index: null });
	return (
		<PickRow
			data={{ "data-mm-role": role }}
			label={label}
			options={choices}
			value={`${role}-${value ?? "off"}`}
			onPick={
				disabled
					? undefined
					: (key) => {
							const item = choices.find((choice) => choice.value === key);
							if (item) pick(item.index);
						}
			}
		/>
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
	const write = useWorkspaceWrite(instance, project, "roles");
	useEffect(() => {
		if (write.waiting) return;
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
	}, [call, project, write.waiting]);
	const stale = !!(edit && current && edit.revision !== current.revision);
	useEffect(() => {
		if (write.waiting || !current || !edit || stale) return;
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
	}, [call, project, edit, current, stale, write.waiting]);

	const save = text("Save roles", "設定を保存");
	const reset = text("Reset roles", "設定をリセット");
	const scope = project || text("Workspace defaults", "共通設定");
	const saving = result === "saving";
	const unknown = result === "unknown";
	const reloadButton = (
		<Button hierarchy="tertiary" onClick={onReload}>
			{text("Reload settings", "設定を再読み込み")}
		</Button>
	);
	if (write.waiting) return <output>{text("Saving model settings…", "モデル設定を保存中…")}</output>;
	if (failed || unknown)
		return (
			<Stack gap="medium">
				<div role="alert">
					{unknown
						? text(
								"Save not confirmed. Reload before trying again.",
								"保存結果を確認できません。再試行の前に設定を再読み込みしてください。",
							)
						: text(
								"Settings may have changed. Reload to review them.",
								"設定が変わった可能性があります。再読み込みして確認してください。",
							)}
				</div>
				{reloadButton}
			</Stack>
		);
	if (!current) return <output>{text("Loading model settings…", "モデル設定を読み込み中…")}</output>;
	const roles = (stale ? undefined : edit?.roles) ?? current.roles;
	const policy = edit && check?.edit === edit ? check : undefined;
	const conflict = policy?.conflict;
	const canSave = !!policy && !conflict && !stale && !saving;
	const efforts = (stale ? undefined : edit?.efforts) ?? current.efforts;
	const supported = (index: number | null) => (index === null ? [] : (current.levels?.[index] ?? []));
	const pick = (role: Role, index: number | null, level?: string | null) => {
		const next = { ...roles, [role]: index };
		const selected =
			level !== undefined
				? level
				: index === roles[role]
					? efforts?.[role]
					: index === current.roles[role]
						? current.efforts?.[role]
						: null;
		const updated = efforts ? { ...efforts, [role]: selected ?? null } : undefined;
		change(
			roleNames.some((key) => next[key] !== current.roles[key] || updated?.[key] !== current.efforts?.[key])
				? { revision: current.revision, roles: next, ...(updated && { efforts: updated }) }
				: undefined,
		);
		show(undefined);
	};
	const auto = text("Default", "既定");
	const effortLabel = (role: Role) => efforts?.[role] ?? auto;
	const confirm = async () => {
		if (!review || stale || (review === "save" && !canSave) || !write.begin()) return;
		show("saving");
		try {
			const settings = await call("roles.save", {
				project,
				roles: review === "reset" ? null : roles,
				...(review === "save" && efforts && { efforts }),
				revision: current.revision,
			});
			change((before) => (before === edit ? undefined : before));
			setCurrent(settings);
			show(review === "reset" ? "reset" : "saved");
		} catch {
			show("unknown");
		} finally {
			ask(undefined);
			write.end();
		}
	};
	const configured = current.projectRoles.map((role) => labels[role][Number(ja)]).join(ja ? "、" : ", ");
	const origin = project
		? configured
			? text(
					`This project sets ${configured}. Other roles use the workspace defaults.`,
					`案件の設定で ${configured} を指定し、残りは共通設定を引き継ぎます。`,
				)
			: text("This project uses the workspace defaults.", "共通設定を引き継ぎます。")
		: text("The original workspace settings apply.", "元のワークスペース設定を使います。");
	const effect = project
		? text(
				"Saving pins all five model choices to this project.",
				"保存すると、この案件では5つの役割すべての設定が固定されます。",
			)
		: text("Changes affect all projects that inherit these roles.", "この設定を引き継ぐすべての案件に反映されます。");
	return (
		<Stack gap="small" align="stretch" data-mm-roles="ready">
			{project && <RepositoryEditor key={project} project={project} call={call} ja={ja} />}
			{project && (
				<AttemptLimitEditor
					key={JSON.stringify([instance, project, current.revision])}
					project={project}
					call={call}
					ja={ja}
				/>
			)}
			<div>
				<RowHeading>{text("Models by role", "役割別モデル")}</RowHeading>
				<RowList>
					{roleNames
						.filter((role) => role !== "home")
						.map((role) => {
							const levels = supported(roles[role]);
							const available = !!efforts && levels.length > 0;
							return (
								<div key={role} className={styles.assignment}>
									<Choice
										role={role}
										value={roles[role]}
										settings={current}
										disabled={saving || stale}
										ja={ja}
										pick={(index) => pick(role, index)}
									/>
									{available && (
										<PickRow
											data={{ "data-mm-effort": role }}
											label={text("Effort", "推論強度")}
											value={efforts[role] ?? "default"}
											options={[
												{ value: "default", label: auto },
												...levels.map((value) => ({ value, label: value })),
											]}
											onPick={
												saving || stale
													? undefined
													: (value) => pick(role, roles[role], value === "default" ? null : value)
											}
										/>
									)}
								</div>
							);
						})}
				</RowList>
			</div>
			<RowNote>
				{current.overridden
					? project
						? text("All roles are pinned to this project.", "この案件ではすべての役割のモデルを固定しています。")
						: text("Using saved workspace defaults.", "保存済みの共通設定を使います。")
					: origin}{" "}
				{text("Existing workflows keep their models.", "既存のタスクグラフのモデルは変わりません。")}
			</RowNote>
			{stale ? (
				<div role="alert">
					{text(
						"Settings changed. The latest choices are shown. Discard the old edits to continue.",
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
				<RowNote>
					<output>{canSave ? effect : text("Checking model choices…", "モデルの組み合わせを確認中…")}</output>
				</RowNote>
			) : (
				result && (
					<output data-mm-roles-saved={result}>
						{result === "reset"
							? text("Roles reset.", "モデル設定をリセットしました。")
							: text("Saved for future work.", "保存しました。次の作業から反映されます。")}
					</output>
				)
			)}
			<Stack direction="row" gap="small" wrap="wrap">
				{edit && (
					<Button disabled={!canSave} data-mm-roles-save="" onClick={() => ask("save")}>
						{save}
					</Button>
				)}
				{edit && (
					<Button disabled={saving} hierarchy="tertiary" onClick={() => change(undefined)}>
						{text("Discard changes", "変更を破棄")}
					</Button>
				)}
				{current.overridden && (
					<Button
						disabled={saving || stale}
						hierarchy="tertiary"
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
									`${effect} Requests may go to different providers.`,
									`${effect} 依頼の送信先が変わる場合があります。`,
								)
					}
					danger={review === "reset"}
					onConfirm={confirm}
					onClose={() => ask(undefined)}
				>
					<Stack gap="small" align="stretch" className={styles.review}>
						<strong>{scope}</strong>
						{review === "save" &&
							roleNames
								.filter((role) => role !== "home")
								.map((role) => (
									<div key={role}>
										<strong>{labels[role][Number(ja)]}</strong> · {name(current, role, roles[role], ja)}
										{efforts && supported(roles[role]).length > 0 && ` · ${effortLabel(role)}`}
									</div>
								))}
					</Stack>
				</ConfirmSheet>
			)}
		</Stack>
	);
}
