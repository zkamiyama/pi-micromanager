// Roam owns the app switcher, sign-in, page lifetime, language and theme.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, CallSplitIcon, Components, componentOf, pageHold } from "@earendil-works/pi-roam/v1/web";
import { AnswerFoot, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { Dashboard } from "./app.tsx";
import { Foot, LaunchHold, NewGoal } from "./chat-goal.tsx";
import { useDashboard } from "./hook.ts";
import { messages } from "./messages.ts";
import { mmPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	pageHold(self, LaunchHold);
	composerPart(self, { slot: "controls", part: "micromanager.studio.goal", component: () => <NewGoal /> });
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
