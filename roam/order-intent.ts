import type { Static } from "@earendil-works/pi-roam/v1";
import type { dispatchTool, repositoryTool } from "./order.ts";

// Coding owns language interpretation. An exact excerpt ties its decision to
// this owner turn, but cannot establish the meaning of the quoted words.
export function dispatchGoal(words: string, decision: Static<typeof dispatchTool.parameters>) {
	if (decision.target !== "task_graph" || decision.intent !== "run_now") return;
	const request = words.trim();
	const excerpt = decision.evidence.trim();
	if (!excerpt || !request.includes(excerpt)) return;
	// Preserve all constraints. Resolved references supplement the request.
	const context = decision.context.trim();
	const goal = context ? `${request}\n\nReferenced work: ${context}` : request;
	return goal.length <= 3000 ? goal : undefined;
}

// Verify identifiers, not linguistic intent. A project slug must be a complete
// identifier in an owner turn, never a prefix of another slug or model output.
export function namedProject(id: string, words: string) {
	const part = (c: string | undefined) => !!c && "abcdefghijklmnopqrstuvwxyz0123456789_-".includes(c);
	const text = words.toLowerCase();
	if (!id || ![...id].every(part)) return false;
	for (let i = text.indexOf(id); i >= 0; i = text.indexOf(id, i + 1))
		if (!part(text[i - 1]) && !part(text[i + id.length])) return true;
	return false;
}

export function orderScope(words: string, prior: string[], args: Static<typeof dispatchTool.parameters>) {
	const project = args.project?.trim().toLowerCase();
	if (
		args.project !== undefined &&
		(!project ||
			!(namedProject(project, words) || (args.context.trim() && prior.some((t) => namedProject(project, t)))))
	)
		return;
	const quote = args.modeEvidence?.trim();
	if (args.mode && (!quote || !words.includes(quote))) return;
	if (args.mode === "yolo" && !namedProject("yolo", quote!)) return;
	return { ...(project ? { project } : {}), ...(args.mode ? { mode: args.mode } : {}) };
}

export function repositoryOrder(words: string, args: Static<typeof repositoryTool.parameters>) {
	const { source, evidence } = args,
		project = args.project.toLowerCase();
	if (args.intent !== "set_now" || words.trim() !== evidence.trim()) return;
	const i = words.indexOf(source),
		j = i + source.length;
	if (i < 0 || words.lastIndexOf(source) !== i) return;
	const before = words.slice(0, i),
		after = words.slice(j);
	if (!namedProject(project, `${before} ${after}`)) return;
	const pairs = ["「」", "『』", "【】", "“”", "''", '""', "``"];
	if (
		!pairs.some((p) => before.at(-1) === p[0] && after[0] === p[1]) &&
		!(
			(!before || " \n\t　をに".includes(before.at(-1)!)) &&
			(!after.trim() || "。、\n".includes(after[0]) || after.startsWith("を") || after.startsWith("に"))
		)
	)
		return;
	return { project, source };
}

// Resolve a visible offer against the *current* registry. Neither a model hint
// nor a single-entry project list can supply a missing address.
export function confirmedProject(offer: string, projects: readonly string[], hint?: string) {
	const matches = projects.filter((id) => namedProject(id, offer));
	if (matches.length === 1 && (!hint || hint === matches[0])) return matches[0];
}

// A reference to an earlier project, or a folder hint, must not overrule
// an explicit current destination. Only owner words, never resolved context.
export function consistentDestination(words: string, projects: readonly string[], project: string) {
	return namedProject(project, words) || !projects.some((id) => namedProject(id, words));
}

type Decision = Static<typeof dispatchTool.parameters>;
type Order = { text: string; project?: string; mode?: "yolo" | "review"; confirmed?: true; requireFolder?: true };

// A reply is not a source of arbitrary instructions. Require the whole reply
// to be affirmative, not just a positive substring of a qualified answer.
const acknowledgements = [
	/^(?:(?:please )?(?:go ahead|proceed) with (?:that|this|the) (?:dag|task graph)|(?:その|この)(?:dag|タスクグラフ)(?:で|を)(?:お願い(?:します)?|進めて(?:ください)?|実行して(?:ください)?))$/u,
	/^(?:ok(?:ay|です)?|yes|yep|yeah|sure|absolutely|agreed|approved|sounds good|looks good|let's do it)$/u,
	/^(?:please )?(?:go ahead|go for it|do it|proceed|carry on|go|run it)(?: please)?$/u,
	/^(?:👍[🏻-🏿]?|👌[🏻-🏿]?|はい|うん|ええ|了解(?:です|しました)?|承認(?:します)?|賛成(?:です)?|もちろん|オッケー?|いい(?:よ|です|ね|ですよ)|大丈夫(?:です)?|それで(?:いいよ|いいです|いこう|行こう))$/u,
	/^(?:じゃあ|では)?(?:このまま|そのまま|その方針で|その内容で|それで|それを|両方とも?)?(?:お願い(?:します|いたします)?|(?:進|すす)めて(?:ください|下さい|いいよ)?|やって(?:ください)?|頼む|実行して(?:ください)?|行こう|いこう)$/u,
];
function assent(words: string) {
	const reply = words.normalize("NFKC").trim().toLowerCase();
	if (!reply || reply.length > 128 || /[\r\n]/.test(reply)) return false;
	const parts = reply
		.replaceAll(/ +/gu, " ")
		.split(/[、,。.!]+/u)
		.map((p) => p.trim())
		.filter(Boolean);
	return (
		parts.length > 0 &&
		parts.every(
			(p, i) =>
				(i > 0 && /^(?:please|thanks|thank you)$/u.test(p)) || acknowledgements.some((pattern) => pattern.test(p)),
		)
	);
}

// The assistant, not the owner, supplies a clear address and one launch
// question. Parse only the visible launch form. Never select a project just
// because a task noun happens to match the registry.
const slug = /^[a-z][a-z0-9-]{0,38}$/u;
const graph = /(?:\bdag\b|\btask[ -]graph\b|\bmulti[ -]?agent\b|タスクグラフ|マルチエージェント)/iu;
const dispatch = /(?:ディスパッチ|\bdispatch\b|multiple agents|複数エージェント)/iu;
const review =
	/(?:手動(?:の)?承認|個別承認|承認制|確認制|手動で承認|manual (?:commit )?approval|review mode|require (?:my )?(?:commit )?approval)/iu;
const negativeMode =
	/(?:\b(?:no|not|without|disable|never|don't) (?:use )?(?:local )?yolo\b|\byolo\s*(?:is )?(?:disabled|off|false|なし|無し|禁止|は?無効|は?オフ|は?不要|ではなく|を?使わ|にしな|でな))/iu;
const qualified =
	/(?:\b(?:if|unless|later|before|when|wait|pending|until|tomorrow|instead|cancel|stop|hold)\b|しない|しません|せず|前に|中止|保留|待って|後で|まで待|明日|もし|なら|場合|たら|それとも|無効|ではなく|か手動|かレビュー|テストだけ)/iu;

export function proposal(offer: string) {
	// Trailing whitespace and emphasis around the entire question do not
	// change its visible destination, work or mode. Keep indentation checks.
	offer = offer.trimEnd().replace(/(^|\n)\*\*([^*\n]+[?？])\*\*$/u, "$1$2");
	if (
		/^(?: {4}| *\t)/mu.test(offer) ||
		offer.length > 3000 ||
		!/^[^?？]+[?？]$/u.test(offer) ||
		negativeMode.test(offer)
	)
		return;
	// No links with invisible destinations, code blocks, quotations or controls.
	if (/(?:^\s*>|[[\]<>`「」『』“”]|~~~|\p{Cf}|\b(?:example|translate|quotation)\b|例文|引用|翻訳)/imu.test(offer))
		return;
	const visible = offer.replaceAll("**", "");
	const q = visible
		.split(/[\n。]|\.\s+/u)
		.at(-1)!
		.trim();
	if (qualified.test(q) || /\b(?:or|after|without (?!publishing)|not|off|tests? for)\b/iu.test(q)) return;
	const en =
		/^(?:shall|should|may|can) (?:I|we) (?:start|run|launch|dispatch) (?:the )?([a-z][a-z0-9-]{0,38}) (.+?) (?:dag|task graph|multi-agent job) now(?: (?:with|in|using) (yolo|review mode|manual (?:commit )?approval))?(?: without publishing)?\?$/iu.exec(
			q,
		);
	const ja =
		/^([a-z][a-z0-9-]{0,38})\s*(?:の|で|：|:)\s*(.+?)(?:DAG|タスクグラフ|マルチエージェント)\s*(?:を|で|として)\s*(?:(YOLO(?:モード)?|手動承認|個別承認|承認制)で)?(?:今から|今すぐ)?(?:実行|起動|開始|ディスパッチ)(?:して(?:も)?(?:いい|よい|よろしい)ですか|しますか|しましょうか)[?？]$/iu.exec(
			q,
		);
	const match = en ?? ja;
	let target = match?.[1],
		work = match?.[2],
		choice = match?.[3];
	if (!match) {
		// One concrete proposal followed by a short, explicitly linked question.
		const link =
			/^(?:この方針で、)?(?:このまま|両方とも|この案を|このDAGを)(?:(YOLO(?:モード)?|手動承認|個別承認|承認制)で)?(?:今から|今すぐ)(?:実行|起動)(?:して(?:も)?(?:いい|よい|よろしい)ですか|しますか|しましょうか)[?？]$/iu.exec(
				q,
			);
		if (!link) return;
		const scope = visible.slice(0, visible.lastIndexOf(q)).trimEnd().split("\n").at(-1);
		if (!scope || qualified.test(scope) || /(?:完了|終了|中断|済み|中止|だけを|だった|しました)/u.test(scope)) return;
		// The graph has to be the object of the launch or the means of
		// carrying out the work, not the topic of tests on a graph editor.
		const action =
			/(?:^|、)([a-z][a-z0-9-]{0,38})\s*(?:の|で|：|:)([^、。]*?(?:DAG|タスクグラフ)(?:を(?:実行|起動|開始)します|で[^。]+(?:行います|進めます)|の両方を(?:進める|実行する)のが適切です))。?$/iu.exec(
				scope,
			);
		if (!action || (scope.match(/(?:DAG|タスクグラフ)/giu)?.length ?? 0) !== 1) return;
		target = action[1];
		work = action[2];
		choice = link[1];
	}
	const project = target?.toLowerCase();
	if (
		!project ||
		!slug.test(project) ||
		!work?.trim() ||
		/^(?:the|this|that|current|その|この|例の|続きの|確認の|後続)$/iu.test(work.trim()) ||
		/^(?:this|the|an?|my|our|your|current|project|in|tests?)$/iu.test(project)
	)
		return;
	const mode: Order["mode"] = choice === undefined ? undefined : namedProject("yolo", choice) ? "yolo" : "review";
	// A mode must be explicit in the question. Repeating the same mode in
	// an explanation is not an additional grant or a competing choice.
	if (/\byolo\b/iu.test(offer) !== (mode === "yolo") || review.test(offer) !== (mode === "review")) return;
	return { project, mode };
}

// A named handoff can be a multi-agent order without the literal word DAG.
// Match the whole current directive, not a positive fragment from a conditional
// reply. Context supplies work, never the verb, parallelism or permission.
function parallelHandoff(words: string, args: Decision) {
	if (!args.context.trim() || !args.evidence.trim() || !words.includes(args.evidence.trim())) return false;
	const request = words.trim();
	if (request.length > 200 || qualified.test(request) || /[\r\n]/u.test(request)) return false;
	const action =
		/(?:handoff|引き継ぎ|引継ぎ)(?:を|の作業を)?\s*(?:最大並列で)?(?:続行|再開|進めて|続けて)|(?:continue|resume)\s+(?:the\s+)?[\w-]+\s+handoff/iu;
	if (!action.test(args.evidence) || !/(?:最大並列|maximum parallelism)/iu.test(request)) return false;
	if (/\byolo\b/iu.test(request) && args.mode !== "yolo") return false;
	return (
		/^(?:[a-z0-9_-]{1,39}|[一-龯ぁ-んァ-ンー]{1,32})の(?:handoff|引き継ぎ|引継ぎ)(?:を|の作業を)?\s*(?:最大並列で)?(?:続行(?:して)?|再開(?:して)?|進めて|続けて)(?:ください)?(?:[\s、,。]+(?:YOLO|手動承認|最大並列)(?:で)?){0,2}[。！!]?$/iu.test(
			request,
		) ||
		/^(?:continue|resume) (?:the )?[a-z0-9_-]{1,39} handoff with maximum parallelism(?: (?:and|with) YOLO)?[.!]?$/iu.test(
			request,
		)
	);
}

export function resolveOrder(words: string, prior: string[], args: Decision, offer?: string): Order | undefined {
	const project = args.project?.trim().toLowerCase();
	if (args.project !== undefined && (!project || !slug.test(project))) return;
	if (assent(words)) {
		if (!offer || words.trim() !== args.evidence.trim()) return;
		const accepted = proposal(offer);
		if (
			!accepted ||
			(project && project !== accepted.project) ||
			(args.mode && args.mode !== accepted.mode) ||
			(args.modeEvidence !== undefined && args.modeEvidence.trim() !== words.trim())
		)
			return;
		const text = dispatchGoal(words, { ...args, context: offer });
		if (!text) return;
		return { text, confirmed: true, project: accepted.project, ...(accepted.mode ? { mode: accepted.mode } : {}) };
	}
	// Do not turn a qualified answer into a new direct order by selecting a
	// positive substring, or by mentioning a graph only in generated context.
	// After a concrete launch question, treat a change as a new discussion,
	// not as a free-standing order that could silently take the folder default.
	if (offer && proposal(offer)) return;
	if (
		assent(args.evidence) ||
		(!graph.test(args.evidence) && !dispatch.test(args.evidence) && !parallelHandoff(words, args))
	)
		return;
	if ((negativeMode.test(words) || review.test(words)) && args.mode !== "review") return;
	const text = dispatchGoal(words, args);
	if (!text) return;
	const scope = orderScope(words, prior, args);
	if (scope) return { text, ...scope };
	// A matching hint is harmless for a project chat. It must never become
	// authority for a different address or bypass the original mode check.
	if (project && orderScope(words, [], { ...args, project: undefined }))
		return { text, project, requireFolder: true, ...(args.mode ? { mode: args.mode } : {}) };
}
