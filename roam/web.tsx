// Roam owns the app switcher, sign-in, page lifetime, language and theme.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, CallSplitIcon, Components, componentOf, pageHold } from "@earendil-works/pi-roam/v1/web";
import { AnswerFoot, composerPart, entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { Dashboard } from "./app.tsx";
import { ChatCard, ChatEntry, Monitor, RebuildEntry, ReturnBar } from "./chat-cards.tsx";
import { ComposerGoal, Foot, LaunchHold } from "./chat-goal.tsx";
import { DagEntry } from "./dag-event.ts";
import { useDashboard } from "./hook.ts";
import { inboxForm } from "./inbox-web.tsx";
import { messages } from "./messages.ts";
import { mmPlugin } from "./plugin.ts";
import { HomeEntry } from "./return-entry.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	pageHold(self, LaunchHold);
	pageHold(self, Monitor);
	entryRenderer(self, HomeEntry, ChatEntry);
	entryRenderer(self, DagEntry, RebuildEntry);
	inboxForm(self, ChatCard);
	composerPart(self, { slot: "below", part: "micromanager.studio.returns", component: ReturnBar });
	composerPart(self, { slot: "controls", part: "micromanager.studio.goal", component: ComposerGoal });
	self.contribute(Components, [componentOf(AnswerFoot, Foot, { replaces: true })]);
	appView(self, {
		id: mmPlugin.app("app"),
		title: messages.message("appTitle"),
		icon: CallSplitIcon,
		component: StudioApp,
	});
});

/** Remount on Studio replacement so no review, selection or message crosses owners. */
function StudioApp() {
	const dashboard = useDashboard();
	return <Dashboard key={dashboard.snapshot?.instance} {...dashboard} />;
}
