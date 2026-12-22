import { plugin, slotOf, useHost, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { afterWrite, writeState } from "./owner-state.ts";
import { mmPlugin } from "./plugin.ts";

// Page-local only. A returning editor must wait for the previous visit's
// write before reading its revision. Keep neither notes nor model choices here.
const writers = plugin(mmPlugin.name).pageSlot<string | undefined>("workspace-writes", { initial: undefined });

export function useWorkspaceWrite(instance: string, project: string, resource: "notes" | "roles") {
	const key = JSON.stringify([instance, project, resource]);
	const [visit] = useState(() => crypto.randomUUID());
	const [owner] = usePageSlot(writers, key);
	const handle = slotOf(useHost(), writers, key);
	return {
		waiting: writeState(owner, visit) === "waiting",
		begin() {
			if (writeState(handle.read(), visit) !== "idle") return false;
			handle.set(visit);
			return true;
		},
		end() {
			handle.set((current) => afterWrite(current, visit));
		},
	};
}
