// The labels carry every dependency. Connecting lines are only an aid for nearby stages.
import { Chip, Collapsible, Heading, KeyValue, Meter, Stack } from "@earendil-works/elanor-react";
import { ExpandMoreIcon, useMessages, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import { Fragment, useMemo } from "react";
import styles from "./app.module.css";
import { messages } from "./messages.ts";
import type { Step } from "./wire.ts";

/** Stable topological rows, with a finite fallback for a partial snapshot. */
function levels(steps: readonly Step[], maxColumns: number) {
	const completed = new Set<string>();
	let rest = steps;
	const layers: Step[][] = [];
	while (rest.length) {
		const row = rest.filter((step) => step.dependsOn.every((id) => completed.has(id)));
		if (!row.length) return [...layers, ...rest.map((step) => [step])];
		for (let i = 0; i < row.length; i += maxColumns) layers.push(row.slice(i, i + maxColumns));
		for (const step of row) completed.add(step.id);
		rest = rest.filter((step) => !completed.has(step.id));
	}
	return layers;
}

function Connections({ above, row }: { above: readonly Step[]; row: readonly Step[] }) {
	return (
		<svg className={styles.edges} aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
			{row.flatMap((step, i) =>
				above.map((parent, j) => {
					if (!step.dependsOn.includes(parent.id)) return null;
					const x = (100 * (j + 0.5)) / above.length;
					const y = (100 * (i + 0.5)) / row.length;
					return (
						<path
							key={JSON.stringify([parent.id, step.id])}
							d={`M${x} 0 C${x} 60 ${y} 40 ${y} 100`}
							vectorEffect="non-scaling-stroke"
						/>
					);
				}),
			)}
		</svg>
	);
}

function Node({ step }: { step: Step }) {
	const { t } = useMessages(messages);
	const { id, title, status, qc, attempts, qcRounds, role, description, dependsOn } = step;
	const tone = ["passed", "integrated", "done"].includes(status)
		? "positive"
		: ["held", "needs_human", "waiting"].includes(status)
			? "warning"
			: "neutral";
	return (
		<Collapsible.Root className={styles.step} data-mm-step={id} data-status={status}>
			<Collapsible.Trigger className={styles.open}>
				<span className={styles.line}>
					<Chip.Root semantic={tone} variant="soft">
						<Chip.Label>{t("status", status)}</Chip.Label>
					</Chip.Root>
					<ExpandMoreIcon />
				</span>
				<strong>{title}</strong>
				<bdi className={styles.caption}>{id}</bdi>
				{dependsOn.length > 0 && (
					<span className={styles.caption}>
						{t("needs")} · <bdi>{dependsOn.join(", ")}</bdi>
					</span>
				)}
			</Collapsible.Trigger>
			<Collapsible.Panel className={styles.panel}>
				<Stack align="stretch" gap="small" className={styles.copy}>
					{description && <div className={styles.description}>{description}</div>}
					<KeyValue.Grid className={styles.details}>
						<KeyValue.Key>{t("role")}</KeyValue.Key>
						<KeyValue.Value>{t("status", role)}</KeyValue.Value>
						<KeyValue.Key>{t("attempts")}</KeyValue.Key>
						<KeyValue.Value>{attempts}</KeyValue.Value>
						<KeyValue.Key>{t("qcRounds")}</KeyValue.Key>
						<KeyValue.Value>{qcRounds}</KeyValue.Value>
						{qc && (
							<>
								<KeyValue.Key>{t("lastQc")}</KeyValue.Key>
								<KeyValue.Value>{t("status", qc.verdict)}</KeyValue.Value>
								<KeyValue.Key>{t("qcRun")}</KeyValue.Key>
								<KeyValue.Value>{qc.runId}</KeyValue.Value>
								<KeyValue.Key>{t("commit")}</KeyValue.Key>
								<KeyValue.Value>{qc.headSha}</KeyValue.Value>
							</>
						)}
					</KeyValue.Grid>
				</Stack>
			</Collapsible.Panel>
		</Collapsible.Root>
	);
}

/** A screen reader can traverse the same order and open each step's evidence. */
export function Dependencies({ steps }: { steps: readonly Step[] }) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const layers = useMemo(() => levels(steps, narrow ? 2 : 3), [steps, narrow]);
	const passed = steps.filter((step) => step.qc?.verdict === "pass").length;
	const running = steps.filter((step) => step.status === "running").length;
	return (
		<Stack align="stretch" gap="medium" className={styles.graph}>
			<Stack direction="row" align="center" gap="auto" wrap="wrap">
				<Heading level={3} size={4}>
					{t("graph")}
				</Heading>
				<span className={styles.caption}>{t("runningCount", running)}</span>
			</Stack>
			{steps.length > 0 ? (
				<Meter.Root value={passed} max={steps.length}>
					<Meter.Label>{t("passedCount", passed, steps.length)}</Meter.Label>
					<Meter.Track>
						<Meter.Indicator />
					</Meter.Track>
				</Meter.Root>
			) : (
				<span>{t("noTasks")}</span>
			)}
			<div>
				{layers.map((row, index) => (
					<Fragment key={row[0].id}>
						{index > 0 && <Connections above={layers[index - 1]} row={row} />}
						<div className={styles.stage}>
							{row.map((step) => (
								<Node key={step.id} step={step} />
							))}
						</div>
					</Fragment>
				))}
			</div>
		</Stack>
	);
}
