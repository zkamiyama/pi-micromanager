import { Button } from "@earendil-works/elanor-react";
import { SheetFrame, useSheet } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useState } from "react";
import type { Participant, ParticipantPage, ParticipantQuery } from "./activity.ts";
import { stepName } from "./home-copy.ts";
import styles from "./participants.module.css";
import type { Step } from "./wire.ts";

type Pull = (query: ParticipantQuery) => Promise<ParticipantPage>;
export type Visit = Participant;
type History = { items: Visit[]; more: boolean; partial: boolean };

// Sequence numbers are visits to a role, not scheduler attempt or QC counters.
// Read a whole window before replacing the preceding one. Never append a
// duplicate after a cursor change, or splice results from two subscriptions.
export async function readParticipants(pull: Pull, limit: number, alive: () => boolean): Promise<History> {
	const items: Visit[] = [];
	const seen = new Set<string>();
	let partial = false;
	while (alive()) {
		const page = await pull({ offset: items.length, previous: items.at(-1)?.key ?? "" });
		if (page.more && page.items.length !== 128) throw Error("Incomplete participant page");
		partial ||= page.partial;
		for (const item of page.items) {
			if (seen.has(item.key) || item.at > (items.at(-1)?.at ?? Infinity)) throw Error("Participant order changed");
			seen.add(item.key);
			items.push(item);
		}
		if (!page.more || items.length >= limit) return { items: items.reverse(), more: page.more, partial };
	}
	throw Error("History closed");
}

export function useParticipants(scope: string | undefined, pull: Pull) {
	const read = useEffectEvent(pull);
	// Workflow is keyed by instance/project/graph. Keep the selected depth
	// across revisions while withdrawing the actual rows on every scope change.
	const [limit, resize] = useState(512);
	const [snapshot, set] = useState<{ scope: string; data: History | null }>();
	useEffect(() => {
		if (!scope) {
			set(undefined);
			return;
		}
		let current = true;
		let timer: ReturnType<typeof setTimeout>;
		const refresh = async () => {
			const data = await readParticipants(read, limit, () => current).catch(() => null);
			if (!current) return;
			set({ scope, data });
			timer = setTimeout(refresh, 5000);
		};
		void refresh();
		return () => {
			current = false;
			clearTimeout(timer);
		};
	}, [scope, limit]);
	return {
		data: scope && snapshot?.scope === scope ? snapshot.data : undefined,
		more: () => resize(limit + 512),
	};
}

const seats = {
	implementer: ["Implementer", "実装"],
	qc: ["QC", "QC"],
	architect: ["Architect", "Architect"],
	supervisor: ["Supervisor", "Supervisor"],
	planner: ["Planner", "Planner"],
};
const results: Record<Participant["status"], [string, string, string]> = {
	reserved: ["Reserved", "予約", "○"],
	created: ["Created", "作成済み", "○"],
	connected: ["Connected", "接続済み", "○"],
	configured: ["Configured", "設定済み", "○"],
	running: ["Running", "実行中", "●"],
	settled: ["Run ended · result unverified", "終了・結果未確認", "?"],
	missingQc: ["No QC verdict", "QC判定なし", "?"],
	sealed: ["Finished", "完了", "✓"],
	failed: ["Failed", "失敗", "×"],
	blocked: ["Blocked", "待機中", "…"],
	uncertain: ["Unknown", "状態不明", "?"],
	waiting: ["Awaiting reply", "回答待ち", "…"],
	queued: ["Reply queued", "再開待ち", "…"],
	stopping: ["Stopping", "停止中", "…"],
	stopped: ["Stopped", "停止", "−"],
	pass: ["Passed", "合格", "✓"],
	fail: ["Failed", "不合格", "×"],
	inconclusive: ["Inconclusive", "判定保留", "?"],
	tested: ["Checks passed", "検査通過", "✓"],
	testFailed: ["Checks failed", "検査失敗", "×"],
	unverified: ["No verified result", "結果未確認", "?"],
	unconfirmed: ["Request · reply unconfirmed", "依頼・応答未確認", "?"],
	replied: ["Replied", "応答済み", "✓"],
	advise: ["Advised", "助言済み", "✓"],
	pause: ["Pause advised", "停止を提案", "Ⅱ"],
	wait: ["Wait advised", "待機を提案", "…"],
	stale: ["Superseded", "失効", "−"],
};
function role(item: Visit, ja: boolean) {
	const seat = seats[item.seat][ja ? 1 : 0];
	switch (item.kind) {
		case "implementation":
			return item.task && item.sequence > 1 ? (ja ? "再実装" : "Rework") : seat;
		case "recheck":
			return ja ? "QC再検査" : "QC recheck";
		case "diagnosis":
			return `${seat} · ${ja ? "調査" : "Diagnosis"}`;
		case "synthesis":
			return `${seat} · ${ja ? "統合案" : "Synthesis"}`;
		default:
			return seat;
	}
}
function format(item: Visit, ja: boolean) {
	const result = results[item.status];
	const label = `${role(item, ja)} ${item.sequence}`;
	const state = result[ja ? 1 : 0];
	const time = new Date(item.at).toLocaleString(ja ? "ja-JP" : "en");
	return { label, state, time, mark: result[2], title: [label, state, item.model, time].filter(Boolean).join(" · ") };
}
export function AgentTrail({
	visits,
	ja,
	detailed = false,
}: {
	visits: readonly Visit[];
	ja: boolean;
	detailed?: boolean;
}) {
	if (!visits.length) return null;
	return (
		<span className={styles.trail} data-detail={detailed}>
			{visits.map((item, index) => {
				const { label, state, mark, title } = format(item, ja);
				return (
					<span key={item.key} className={styles.link}>
						{index > 0 && <span aria-hidden="true">›</span>}
						<span data-mm-agent={item.seat} data-result={item.status} className={styles.chip} title={title}>
							<span aria-hidden="true">
								{label} <b>{mark}</b>
								{(detailed ||
									[
										"inconclusive",
										"missingQc",
										"settled",
										"unverified",
										"unconfirmed",
										"pause",
										"advise",
										"waiting",
										"running",
									].includes(item.status)) &&
									` ${state}`}
							</span>
							<span className={styles.reader}>{title}</span>
						</span>
					</span>
				);
			})}
		</span>
	);
}

export function Participants({
	roster,
	steps,
	ja,
}: {
	roster: ReturnType<typeof useParticipants>;
	steps: readonly Step[];
	ja: boolean;
}) {
	const sheet = useSheet();
	const title = ja ? "全エージェント" : "All agents";
	const { data } = roster;
	const note =
		data === undefined
			? ja
				? "履歴を読み込み中…"
				: "Loading history…"
			: data === null
				? ja
					? "履歴を取得できません"
					: "History unavailable"
				: data.partial
					? ja
						? "相談履歴は未確認です"
						: "Consultation history unavailable"
					: !data.items.length
						? ja
							? "実行記録はまだありません"
							: "No runs recorded yet"
						: "";
	const names = new Map(
		steps.map((step, index) => [step.id, `${String(index + 1).padStart(2, "0")} · ${stepName(step, ja)}`]),
	);
	const other = data?.items.filter((r) => !r.task || !names.has(r.task)) ?? [];
	return (
		<>
			<Button hierarchy="tertiary" data-mm-participants="open" onClick={() => sheet.open("participants")}>
				{title}
				{data ? ` (${data.items.length}${data.more || data.partial ? "+" : ""})` : data === null ? " · ?" : "…"}
			</Button>
			{other.length > 0 && (
				<span className={styles.other}>
					{ja ? "グラフ全体・過去の工程" : "Graph / earlier steps"}
					<AgentTrail visits={other} ja={ja} />
				</span>
			)}
			{sheet.isOpen("participants") && (
				<SheetFrame title={title} onClose={sheet.close}>
					<section className={styles.list} data-mm-participants="list">
						<p>
							{ja
								? "開始順の実行履歴です。番号は工程・役割ごと、相談はグラフ内の役割ごとに数えます。実装の検査と独立QCは別の結果です。"
								: "Runs by start time, numbered per step and role. Consultations are numbered per role across the graph. Implementation checks are separate from independent QC."}
						</p>
						{data?.more && <Button onClick={roster.more}>{ja ? "以前の実行を表示" : "Load earlier runs"}</Button>}
						{note && <output>{note}</output>}
						{data?.items.map((item) => {
							const { label, state, time, mark } = format(item, ja);
							return (
								<div key={item.key} className={styles.row} data-mm-visit={item.seat}>
									<span>
										{(item.task && names.get(item.task)) ||
											(ja ? "グラフ全体・過去の工程" : "Graph / earlier steps")}
									</span>
									<strong>
										{label}
										{item.kind === "consultation" && (ja ? " · 相談" : " · Consultation")}
									</strong>
									<span className={styles.result} data-result={item.status}>
										{mark} {state}
									</span>
									<span>{item.model || (ja ? "モデル不明" : "Model unavailable")}</span>
									<time dateTime={new Date(item.at).toISOString()}>{time}</time>
								</div>
							);
						})}
					</section>
				</SheetFrame>
			)}
		</>
	);
}
