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

export { explicitRun } from "./order-intent.ts";
