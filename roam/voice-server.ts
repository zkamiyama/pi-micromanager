import { callerKeyOf, contribute, type FacetHost, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { admitOwner, Http, OwnerAccess, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { mmPlugin } from "./plugin.ts";
import { VoiceCache } from "./voice-cache.ts";
import { VoiceAccess } from "./voice-contract.ts";
import { voiceFiles } from "./voice-files.ts";
export function serveVoices(host: FacetHost<PiRoamPrincipal>) {
	host.serve(
		VoiceAccess,
		(_params, principal) => ({
			address: async ({ name }, ctx) => {
				if (principal.kind !== "person" || !principal.signIn || !voiceFiles.some((f) => f.name === name))
					throw Error("Voice unavailable");
				const signIns = await ctx.get(SignIns, {});
				return (
					await signIns.urlToken(
						{ signIn: principal.signIn, path: `${mmPlugin.route("voice")}/${name}`, lasts: "once" },
						ctx,
					)
				).url;
			},
		}),
		{ admit: admitOwner, untraced: true },
	);
	contribute(host, mmPlugin.id("voice-files"), (self) => {
		const runtime = self.registry(ServerRuntime);
		let cache: VoiceCache | undefined;
		self.contribute(Http, {
			routes: {
				[`GET ${mmPlugin.route("voice")}/:name`]: {
					handler: async (request, ctx) => {
						const person = ctx.principal as PiRoamPrincipal;
						if (person.kind !== "person") return { kind: "error", status: 403 };
						const access = await ctx.get(OwnerAccess, { callerKey: callerKeyOf(person) });
						if (!access.owner.value) return { kind: "error", status: 403 };
						const file = voiceFiles.find((f) => f.name === request.params.name);
						if (!file) return { kind: "error", status: 404 };
						try {
							cache ??= new VoiceCache(runtime.value.cacheDir);
							const { bytes, source } = await cache.get(file.name);
							return {
								kind: "bytes",
								size: bytes.length,
								mime: "application/octet-stream",
								headers: { "X-Voice-Source": source, "Cache-Control": "no-store" },
								read: async (offset, length) => bytes.subarray(offset, offset + length),
							};
						} catch {
							return { kind: "error", status: 503 };
						}
					},
				},
			},
		});
	});
}
