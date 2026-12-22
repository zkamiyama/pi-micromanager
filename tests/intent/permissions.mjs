// Read the actual pre-confirmation DOM separately from the accepted profile.
import { standalone } from "./standalone.mjs";
import assert from "node:assert/strict";
import { DurableRunHost } from "../../dist/runtime/durable-runner.js";
const original = DurableRunHost.prototype.launch;
DurableRunHost.prototype.launch = async () => {
  throw Error(
    "Stopped after storing the admission receipt for this local test.",
  );
};
try {
  await standalone(
    { publication: [{ repository: "fixture/disposable", baseBranch: "main" }] },
    async ({ app, p, q, open, click }) => {
      const settings = async (tab) => {
        await tab.getByTitle("設定", { exact: true }).click();
        return tab.locator('textarea[rows="15"]');
      };
      const save = async (tab) => {
        const saved = tab.waitForResponse("**/api/auto.quick.configure");
        await click(tab, "目標の設定を保存");
        const r = await saved;
        const result = await r.json();
        assert.equal(r.status(), 200, JSON.stringify(result));
        return result.profile;
      };
      await open(p);
      const first = await settings(p);
      const initial = JSON.parse(await first.inputValue());
      const profile = await save(p);
      assert.equal(profile.permissions.actions["github.pr.merge"], "ask");
      const goal = p.getByPlaceholder("例　請求書に配送先の住所を追加");
      const long = "x".repeat(4000) + "Keep backups";
      await goal.fill(long);
      assert.equal(await goal.inputValue(), long);
      assert(
        await p
          .getByRole("button", { name: "計画して実行", exact: true })
          .isDisabled(),
      );
      await goal.fill("Fixture");
      const before = await p.locator(".setup").innerText();
      function readKey(key) {
        const match = before.match(
          new RegExp(key.replaceAll(".", "[.]") + "\\s+(ask|allow|deny)"),
        );
        assert(match, "Missing setting " + key);
        return match[1];
      }
      const mergeLabel = before.match(/自動マージ\s+(有効|無効)/);
      assert(mergeLabel);
      const shown = {
        push: readKey("git.push"),
        create: readKey("github.pr.create"),
        merge: readKey("github.pr.merge"),
        autoMerge: mergeLabel[1] === "有効",
      };
      await open(q);
      const second = await settings(q);
      let release;
      const hold = new Promise((r) => (release = r));
      await p.route(
        "**/api/auto.quick.start",
        async (route) => {
          await hold;
          await route.continue();
        },
        { times: 1 },
      );
      const start = p.waitForRequest("**/api/auto.quick.start"),
        finish = p.waitForResponse("**/api/auto.quick.start");
      const confirming = p.waitForEvent("dialog");
      await click(p, "計画して実行");
      assert.match((await confirming).message(), /表示された権限/);
      const request = (await start).postDataJSON();
      if (process.argv[2] === "change") {
        initial.config.finalization.autoMerge = true;
        for (const action of [
          "git.push",
          "github.pr.create",
          "github.pr.merge",
        ])
          initial.permissions.actions[action] = "allow";
        await second.fill(JSON.stringify(initial));
        await save(q);
      }
      release();
      const res = await finish;
      const receipt = await res.json();
      if (res.status() !== 200) {
        assert(
          process.argv[2] === "change" &&
            [400, 409, 422].includes(res.status()) &&
            receipt.error,
          "Expected an explicit refusal",
        );
        const snapshot = await app.inject({
          method: "POST",
          path: "/api/snapshot",
          headers: {
            host: app.authority,
            authorization: "Bearer " + app.secret,
          },
          payload: {},
        });
        const goals = snapshot.json().quick?.goals;
        assert(
          Array.isArray(goals) && goals.length === 0,
          "Refusal requires evidence that nothing was reserved",
        );
        console.log("FACT " + JSON.stringify({ shown, stored: null }));
      } else {
        assert.equal(receipt.requestId, request.requestId);
        const actions = receipt.profile.permissions.actions;
        const stored = {
          push: actions["git.push"],
          create: actions["github.pr.create"],
          merge: actions["github.pr.merge"],
          autoMerge: receipt.profile.config.finalization.autoMerge,
        };
        console.log("FACT " + JSON.stringify({ shown, stored }));
      }
    },
  );
} finally {
  DurableRunHost.prototype.launch = original;
}
