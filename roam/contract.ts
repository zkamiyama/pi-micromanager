// A single owner-only remote. The tab never receives the Studio URL or its bearer.
import { lit, method, obj, Server, type Static, union } from "@earendil-works/pi-roam/v1";
import { mmPlugin } from "./plugin.ts";
import { Command, Outcome, Snapshot } from "./wire.ts";
import { Work, WorkReply } from "./workspace-api.ts";

const Feed = union([
	obj({ status: lit("loading") }),
	obj({ status: lit("offline") }),
	obj({ status: lit("ready"), snapshot: Snapshot }),
]);
export type Feed = Static<typeof Feed>;

/** Last successful read or an explicit withdrawal. Stop polling when the last view closes. */
export const Dashboard = mmPlugin.remote(
	"dashboard",
	{
		version: 3,
		params: {},
		hostAddress: () => Server(),
		admission: obj({}),
		state: { feed: Feed },
		methods: { send: method(Command, Outcome), work: method(Work, WorkReply) },
	},
	{ linger: false },
);
