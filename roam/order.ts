import { method, obj, PersonId, Server, str } from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { mmPlugin } from "./plugin.ts";

export const CodingOrder = mmPlugin.remote("coding-order", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		submit: method(
			obj({
				person: PersonId,
				conversation: ConversationKey,
				entry: str({ min: 1, max: 100 }),
				machine: MachineId,
				folder: str({ max: 4096 }),
				text: str({ min: 1, max: 3000 }),
			}),
			str({ max: 500 }),
		),
	},
});

// Intention is judged by Coding. A question, example, or negation is not a grant.
export function explicitRun(text: string) {
	return (
		/(?:\bdag\b|task graph|multi[- ]?agent|タスクグラフ|マルチエージェント|複数のエージェント)/iu.test(text) &&
		/(?:\b(?:run|execute|launch|start|dispatch)\b|実行|走らせ|発注|着手|開始|実装して|進めて)/iu.test(text) &&
		!/(?:[?？]|\b(?:don.t|not|never|example|explain|hypothetical|without (?:executing|running|starting)|only plan|plan only|dry run|just plan|how to)\b|しない|してほしくない|実行はしない|しないで|せず|やめ|禁止|できる|例え|たとえば|とは|まだ|だけで|見送|待って|説明|しなく|不要|計画だけ|見積もり|禁止)/iu.test(
			text,
		)
	);
}
