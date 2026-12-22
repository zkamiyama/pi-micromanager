// Small enough for a graph card. Show the tail of the current text in place,
// then replace it on commit. Don't announce every partial token to AT.
import type { Row } from "./activity.ts";
import styles from "./app.module.css";
import { useUiMessages } from "./messages.ts";

const clock = new Intl.DateTimeFormat(undefined, {
	hour: "2-digit",
	minute: "2-digit",
	second: "2-digit",
	hourCycle: "h23",
});
export function CardLog({
	row,
	multiple = false,
	expanded = false,
}: {
	row: Row;
	multiple?: boolean;
	expanded?: boolean;
}) {
	const { t } = useUiMessages();
	const ja = t("locale") === "ja";
	// A tool start and its receipt use a single visible line.
	const visible = row.entries.filter(({ kind, text }, i) => {
		const next = row.entries[i + 1];
		return !(
			kind === "tool_started" &&
			next?.text === text &&
			(next.kind === "tool_finished" || next.kind === "error")
		);
	});
	const entries = expanded ? visible : visible.slice(-4);
	return (
		<span
			className={styles.log}
			data-expanded={expanded}
			data-mm-live={row.live ? "active" : "sealed"}
			aria-live="off"
		>
			{!expanded && (multiple || row.model) && (
				<span className={styles.model}>
					{multiple && <b>{t("status", row.seat)} · </b>}
					<bdi>{row.model}</bdi>
					{row.entries.at(-1)?.kind === "message_delta" && (
						<span className={styles.streaming}>{t("status", "message_delta")}</span>
					)}
				</span>
			)}
			{row.entries.length === 0 && row.live && (
				<span className={styles.muted}>{ja ? "応答を待っています…" : "Waiting for output…"}</span>
			)}
			{entries.map(({ at, kind, text }, i) => {
				const tool = kind === "tool_started" || kind === "tool_finished" || kind === "error";
				return (
					<span key={kind + String(i)} data-mm-event={kind} className={styles.record}>
						<time>{clock.format(at)}</time>
						<span>
							{tool ? (
								<>
									<b>{text}</b> ·{" "}
									{kind === "tool_started"
										? t("status", "running")
										: kind === "tool_finished"
											? t("status", "done")
											: t("status", "failed")}
								</>
							) : (
								<bdi>{text}</bdi>
							)}
						</span>
					</span>
				);
			})}
		</span>
	);
}
