// The workspaces host supplies the actual plan and applies its own immutable preview.
export interface DagScope {
	project: string;
	workflowId: string;
	revision: number;
	generation: number;
}
export interface Edges {
	id: string;
	after: string[];
}
export interface AddedStep extends Edges {
	title: string;
	requirements: string;
	constraints: string;
	nonGoals: string;
	criteria: string[];
}
export interface Revision {
	reason: string;
	add: AddedStep[];
	remove: string[];
	rewire: Edges[];
}
export interface DagInfo {
	tasks: (Edges & { title: string; locked: boolean })[];
	barrier: boolean;
	remaining: number;
	retired: string[];
}
export interface ReviewedStep extends Edges {
	title: string;
	description: string;
	criteria: string[];
}
export interface Review {
	ticket: string;
	enabled: boolean;
	revision: number;
	reason: string;
	before: ReviewedStep[];
	after: ReviewedStep[];
}
export interface DagReceipt {
	revision: number;
	enabled: boolean;
}
export interface DagApi {
	"dag.info": [DagScope, DagInfo];
	"dag.preview": [DagScope & { change: Revision }, Review];
	"dag.apply": [DagScope & { ticket: string }, DagReceipt];
}
