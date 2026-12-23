import type { Approval } from "./wire.ts";

export function ReworkNote({
	approval,
	ja,
	className,
}: {
	approval: Pick<Approval, "action" | "rework">;
	ja: boolean;
	className: string;
}) {
	const { rework } = approval;
	if (approval.action !== "git.commit" || !rework) return null;
	const { attempt, reason } = rework;
	return (
		<div className={className} data-mm-rework={attempt}>
			<strong>{ja ? `再承認の依頼 · 実装${attempt}回目` : `Rework · Implementation attempt ${attempt}`}</strong>
			{reason.trim() && !reason.includes("[withheld]") ? (
				<>
					<div>{ja ? "前回のQCで不合格になった理由" : "Why the previous attempt failed QC"}</div>
					<bdi>{reason}</bdi>
				</>
			) : (
				<div>
					{ja
						? "前回のQCで不合格になった理由を表示できません。工程の履歴を確認してください。"
						: "Previous QC details are unavailable. Check the step history."}
				</div>
			)}
		</div>
	);
}
