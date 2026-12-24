// Opening the sheet is not a decision. Only the original owner can record
// a read, and only a verified response can settle the native request as answered.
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
