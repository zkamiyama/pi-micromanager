// Coding interprets intent. This gate can only narrow an order, never send one.
// Keep examples and pasted code out of both the request and withdrawal cues.
function ownerWords(text: string) {
	return text
		.replace(/^\s*>.*$/gm, " ")
		.replace(
			/(?:```|~~~)[\s\S]*?(?:```|~~~|$)|`[^`]*`|"[^"]*"|(?<!\w)'[^']*'|“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』/gu,
			" ",
		);
}

const graph = /\bdag\b|\btask graph\b|\bmulti[- ]?agents?\b|タスクグラフ|マルチエージェント|複数のエージェント/iu;
// "Run tests for the DAG editor" asks to run the tests. Require the graph,
// an agent group, or a direct reference to the proposed work as the object.
const englishOrder =
	/(?:^|[.!;:,\n]|\b(?:please|kindly|and|then|now)\b)\s*(?:run|execute|launch|start|dispatch)\s+(?:(?:the|a|my|our|this|that|your)\s+)?(?:dag|task graph|multi[- ]?agents?(?: (?:job|task graph|task))?|(?:multiple|several|two|three|four|\d+) agents)\b(?=\s*(?:[.!;:,]|$|(?:now|please|to|for|with|in|on|using|and)\b))/iu;
const referenceOrder =
	/(?:^|[.!;:,\n]|\b(?:please|kindly|and|then|now)\b)\s*(?:run|execute|launch|start|dispatch)\s+(?:this|that|it)\b(?=\s*(?:[.!;,]|$|now\b|with\b|in parallel\b|using\b))/iu;
const japaneseOrder = /(?:実行|発注|着手|開始)(?:して|しといて|を?お願い|$)|走らせて|実装して|進めて/u;
const uncertain =
	/[?？]|\b(?:don.t|not|never|example|explain|hypothetical|without (?:executing|running|starting)|only plan|plan only|dry[- ]run|just plan|how to|if (?:approved|needed)|later|tomorrow|next week|never mind)\b/iu;
// A condition on the launch differs from a condition inside the work ("check if…").
const delayedLaunch =
	/\b(?:dag|task graph|multi[- ]?agent (?:job|task)|agents|run (?:it|this|that))\s*,?\s*(?:but\s+)?(?:only\s+)?(?:if|unless|after|once|when|until|pending|subject to)\b/iu;
const conditional =
	/\b(?:if|unless|until|once|when|after|before|wait for|subject to|pending approval)\b[^.!?\n]{0,90}\b(?:approval|confirmation|permission|approve|confirm|go-ahead|consent|tests? pass|run|launch|start|execute|dispatch)\b|\b(?:translate|quote|rephrase)\s*[:：]|(?:たら|場合|してから|を取ってから|許可後|確認後|するまで|する前に|の前に|条件付き)/iu;
const deferred =
	/しない|しません|してほしく(?:ない|ありません)|して(?:いない|いません|いるか|るか|いた|ました|もらえますか|も問題|もよい|もいい|いい)|しては(?:いけ|なら)|せず|やめ|禁止|できる|例え|たとえば|とは|まだ|だけで|見送|待って|説明|しなく|不要|計画だけ|見積もり|承認(?:後|したら)|明日|来週|後で|あとで|して(?:ください)?と(?:いう|書|表示|言|伝)|(?:DAG|タスクグラフ|マルチエージェント)\s*の\s*[^。！？、\n]{1,40}を\s*(?:実行|開始|走らせ)/iu;
const withdrawn =
	/\b(?:cancel|abort|pause|stop|hold)\b(?!\s+(?:button|control|link)\b)|(?:中止|停止|保留|キャンセル)(?!ボタン)|止めて/iu;

export function explicitRun(text: string) {
	const words = ownerWords(text).trim();
	return (
		graph.test(words) &&
		(englishOrder.test(words) || referenceOrder.test(words) || japaneseOrder.test(words)) &&
		!uncertain.test(words) &&
		!delayedLaunch.test(words) &&
		!conditional.test(words) &&
		!deferred.test(words) &&
		!withdrawn.test(words)
	);
}
