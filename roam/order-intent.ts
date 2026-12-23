// Coding interprets intent. This gate can only narrow an order, never send one.
// Keep examples and pasted code out of both the request and withdrawal cues.
function ownerWords(text: string) {
	return text
		.replace(/^\s*>.*$/gm, " ")
		.replace(/```[\s\S]*?(?:```|$)|`[^`]*`|"[^"]*"|(?<!\w)'[^']*'|“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』/gu, " ");
}

const graph = /\bdag\b|task graph|multi[- ]?agent|タスクグラフ|マルチエージェント|複数のエージェント/iu;
// A noun such as "the last run" or 実行状況 does not direct Coding to act.
const englishOrder = /(?:^|[.!;:,\n]|\b(?:please|kindly|and|then|now))\s*(?:run|execute|launch|start|dispatch)\b/iu;
const japaneseOrder = /(?:実行|発注|着手|開始)(?:して|しといて|を?お願い|$)|走らせて|実装して|進めて/u;
const uncertain =
	/[?？]|\b(?:don.t|not|never|example|explain|hypothetical|without (?:executing|running|starting)|only plan|plan only|dry run|just plan|how to|after (?:I approve|(?:my |our )?(?:approval|confirmation))|if (?:approved|needed)|later|tomorrow|next week|wait until|never mind)\b/iu;
const deferred =
	/しない|しません|してほしく(?:ない|ありません)|して(?:いない|いません|いるか|るか)|してもいい|していい|しては(?:いけ|なら)|せず|やめ|禁止|できる|例え|たとえば|とは|まだ|だけで|見送|待って|説明|しなく|不要|計画だけ|見積もり|承認(?:後|したら)|明日|来週|後で|あとで/u;
const withdrawn =
	/\b(?:cancel|abort|pause|stop|hold)\b(?!\s+(?:button|control|link)\b)|(?:中止|停止|保留|キャンセル)(?!ボタン)|止めて/iu;

export function explicitRun(text: string) {
	const words = ownerWords(text).trim();
	return (
		graph.test(words) &&
		(englishOrder.test(words) || japaneseOrder.test(words)) &&
		!uncertain.test(words) &&
		!deferred.test(words) &&
		!withdrawn.test(words)
	);
}
