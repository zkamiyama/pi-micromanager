export function actionable(kind: string) {
	return (
		kind === "permission" ||
		kind === "clarification" ||
		kind === "intervention" ||
		kind === "review" ||
		kind === "compare" ||
		kind === "recovery"
	);
}
export function disposition(active: boolean, answered: boolean) {
	return active ? "keep" : answered ? "answer" : "withdraw";
}
