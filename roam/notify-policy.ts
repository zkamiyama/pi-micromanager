export function eligible(owner: boolean, exact: boolean, current: boolean, enabled: boolean, delivered: boolean) {
	return owner && exact && current && enabled && !delivered;
}
export function permitTool(lesson: boolean, used: boolean) {
	return lesson && !used;
}
export function terminate(rounds: number) {
	return rounds >= 2;
}
