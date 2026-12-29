import { spatialEnabled } from "./voice-config.ts";
// Unix HTTP stays on the server. Neither the socket path nor an HTTP route comes from a tab.

import { Buffer } from "node:buffer";
import { once } from "node:events";
import { lstat } from "node:fs/promises";
import { type IncomingMessage, request } from "node:http";
import { join } from "node:path";
import { checkValue, obj, type Schema } from "@earendil-works/pi-roam/v1";
import { Batch, NoticePage, ParticipantPage, type ParticipantQuery, Scope } from "./activity.ts";
import { parseLaunches } from "./launch-report.ts";
import { Command, Outcome, Snapshot } from "./wire.ts";
import { Work, WorkReply } from "./workspace-api.ts";

const Reply = obj({ outcome: Outcome });
const MAX_COMMAND = 8192;
const MAX_SNAPSHOT = 512 * 1024;

/** Read a complete, size-limited JSON response. Never forward HTTP diagnostics or extra fields to Roam. */
async function read<T>(response: IncomingMessage, schema: Schema<T>): Promise<T> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of response) {
		size += chunk.length;
		if (size > MAX_SNAPSHOT) throw Error("Oversize Studio response");
		chunks.push(chunk);
	}
	if (response.statusCode !== 200 || !response.complete) throw Error("Incomplete Studio response");
	const result: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
	if (checkValue(schema, result) !== undefined) throw Error("Invalid Studio response");
	return result as T;
}

async function socketFor(home: string) {
	const config = join(home, ".config");
	const directory = join(config, "pi-micromanager");
	const socketPath = join(directory, "roam.sock");
	const uid = process.getuid?.();
	if (uid === undefined || Buffer.byteLength(socketPath) > 107) throw Error("Unsupported Studio socket");
	const parent = await lstat(config);
	if (!parent.isDirectory() || parent.uid !== uid || (parent.mode & 0o022) !== 0)
		throw Error("Unsafe config directory");
	const folder = await lstat(directory);
	if (!folder.isDirectory() || folder.uid !== uid || (folder.mode & 0o077) !== 0)
		throw Error("Unsafe Studio directory");
	const socket = await lstat(socketPath);
	if (!socket.isSocket() || socket.uid !== uid || (socket.mode & 0o077) !== 0) throw Error("Unsafe Studio socket");

	return socketPath;
}

/** Decode a bounded frame before updating the held value. A partial line never reaches Roam. */
export async function watchActivity(home: string, scope: Scope, signal: AbortSignal, show: (batch: Batch) => void) {
	const socketPath = await socketFor(home);
	if (checkValue(Scope, scope) !== undefined) throw Error("Invalid activity scope");
	signal.throwIfAborted();
	const req = request({
		agent: false,
		socketPath,
		signal,
		method: "POST",
		path: "/v1/activity",
		headers: { ...(spatialEnabled && { "x-mm-speech": "1" }), "content-type": "application/json" },
	});
	req.on("error", () => {}); // The signal can abort after the response has already started.
	req.setTimeout(8000, () => req.destroy(Error("Activity timeout")));
	const response = once(req, "response");
	req.end(JSON.stringify(scope));
	const [incoming] = (await response) as [IncomingMessage];
	try {
		if (incoming.statusCode !== 200 || incoming.headers["content-type"] !== "application/x-ndjson")
			throw Error("No activity");
		let pending = Buffer.alloc(0);
		const decode = new TextDecoder("utf-8", { fatal: true });
		for await (const chunk of incoming) {
			pending = Buffer.concat([pending, chunk]);
			let end = pending.indexOf(10);
			while (end !== -1) {
				if (end > 131072) throw Error("Oversize activity");
				if (end) {
					const data: unknown = JSON.parse(decode.decode(pending.subarray(0, end)));
					if (checkValue(Batch, data) !== undefined) throw Error("Invalid activity");
					if (!signal.aborted) show(data as Batch);
				}
				pending = pending.subarray(end + 1);
				end = pending.indexOf(10);
			}
			if (pending.length > 131072) throw Error("Oversize activity");
		}
	} finally {
		incoming.destroy();
	}
}

async function exchange<T>(
	home: string,
	schema: Schema<T>,
	body?: string,
	abort?: AbortSignal,
	workspace: boolean | "notices" | "participants" = false,
): Promise<T> {
	const socketPath = await socketFor(home);
	const timeout = AbortSignal.timeout(body === undefined ? 5000 : 15000);
	const signal = abort ? AbortSignal.any([timeout, abort]) : timeout;
	signal.throwIfAborted();
	return new Promise((resolve, reject) => {
		const req = request(
			{
				agent: false,
				socketPath,
				signal,
				...(body === undefined
					? { method: "GET", path: "/v1/snapshot" }
					: {
							method: "POST",
							path:
								workspace === "participants"
									? "/v1/participants"
									: workspace === "notices"
										? "/v3/notices"
										: workspace
											? "/v1/workspace"
											: "/v1/command",
							headers: { "content-type": "application/json" },
						}),
			},
			(response) => read(response, schema).then(resolve, reject),
		);
		req.on("error", reject);
		req.end(body);
	});
}

/** No response, unsupported protocol and malformed data all withdraw the last visible snapshot. */
export async function snapshot(home: string, signal?: AbortSignal): Promise<Snapshot | null> {
	try {
		return await exchange(home, Snapshot, undefined, signal);
	} catch {
		return null;
	}
}

/** Once a write is attempted, a missing reply never justifies replay. */
export async function send(home: string, command: Command, signal?: AbortSignal): Promise<Outcome> {
	if (checkValue(Command, command) !== undefined) return "denied";
	const body = JSON.stringify(command);
	if (Buffer.byteLength(body) > MAX_COMMAND) return "denied";
	try {
		return (await exchange(home, Reply, body, signal)).outcome;
	} catch {
		return "unknown";
	}
}

export async function work(home: string, command: Work, signal?: AbortSignal): Promise<WorkReply> {
	const body = JSON.stringify(command);
	if (checkValue(Work, command) !== undefined || Buffer.byteLength(body) > 196608)
		return { ok: false, error: "Invalid workspace request." };
	try {
		return await exchange(home, WorkReply, body, signal, true);
	} catch {
		return { ok: false, error: "Connection lost. Verify the outcome before trying again." };
	}
}

export function pullNotices(home: string, query: unknown, signal?: AbortSignal) {
	return exchange(home, NoticePage, JSON.stringify(query), signal, "notices");
}

export function pullParticipants(home: string, scope: Scope, query: ParticipantQuery, signal?: AbortSignal) {
	return exchange(
		home,
		ParticipantPage,
		JSON.stringify({ ...scope, offset: query.offset, previous: query.previous }),
		signal,
		"participants",
	);
}

// This private, read-only operation is intentionally absent from Work (the
// browser remote). The server checks each row's conversation before release.
export async function pullLaunches(home: string, instance: string, id?: string, signal?: AbortSignal) {
	const body = JSON.stringify({
		op: "goal.diagnostics",
		instance,
		payload: JSON.stringify(id ? { requestId: id } : {}),
	});
	const result = await exchange(home, WorkReply, body, signal, true);
	if (!result.ok) throw Error("Launch history unavailable");
	return parseLaunches(result.value, id);
}
