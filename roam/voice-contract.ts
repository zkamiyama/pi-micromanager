import { method, obj, Server, str } from "@earendil-works/pi-roam/v1";
import { mmPlugin } from "./plugin.ts";
export const VoiceAccess = mmPlugin.remote(
	"voice-access",
	{
		version: 1,
		params: {},
		hostAddress: () => Server(),
		admission: obj({}),
		state: {},
		methods: { address: method(obj({ name: str({ max: 64 }) }), str({ max: 2048 })) },
	},
	{ linger: false },
);
