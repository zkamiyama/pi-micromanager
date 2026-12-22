// Only the owner can request project notes or search results. Nothing here is part of the live feed.
export interface Evidence {
	query: string;
	evidenceDigest: string;
	count: number;
	project: string;
	routing: string;
}

export interface Hint {
	text: string;
	pinned: boolean;
	updatedAt: string;
}

interface Note extends Hint {
	id: string;
	source?: string;
}

interface Suggestion {
	runId: string;
	text: string;
	source: string;
}

type SearchMode = "local" | "keyword" | "disabled" | "unavailable";
export interface Notes {
	search: SearchMode;
	revision: string;
	items: Note[];
	suggestions: Suggestion[];
}
export interface Recall {
	search: SearchMode;
	hints: Hint[];
	memoryDigest: string;
}

interface Match {
	project: string;
	workflowId: string;
	taskId: string;
	runId: string;
	headSha: string;
	kind: string;
	attempt: number;
	outcome: string;
	summary: string;
}

export interface SearchResults {
	routing: string;
	evidenceDigest: string;
	more: boolean;
	rows: Match[];
	excerpt: (Match & {
		checks?: { id: number; verdict: string; file: string; line: number; evidence: string }[];
		failures?: string[];
		counterexample?: string;
	})[];
}

type Revision = { project: string; revision: string };
export interface KnowledgeApi {
	"knowledge.list": [{ project: string }, Notes];
	"knowledge.save": [Revision & { text: string; pinned: boolean; id?: string; runId?: string }, Notes];
	"knowledge.forget": [Revision & { id: string }, Notes];
	"knowledge.preview": [Revision & { text: string }, Recall];
	"knowledge.search": [{ project: string; query: string }, SearchResults];
}
