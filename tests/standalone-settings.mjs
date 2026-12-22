// Exercise the real host and two browser clients. Only the live worker in the
// abort test is synthetic. These checks never start a model or publish work.
import { test } from "node:test";
import assert from "node:assert/strict";
import { standalone } from "./intent/standalone.mjs";

const options = {
  publication: [{ repository: "fixture/disposable", baseBranch: "main" }],
};
const button = (p, name) => p.getByRole("button", { name, exact: true });
const settings = (p) => p.getByTitle("設定", { exact: true }).click();
const quick = (p) => p.locator('textarea[rows="15"]');
const manual = (p) => p.locator('textarea[rows="12"]');
const saveQuick = "目標の設定を保存";
const saveManual = "この作業に設定を保存";

async function createTask(p) {
  await p.getByPlaceholder("開発する内容と完了条件").fill("Confirm expenses");
  await button(p, "公開なしでタスクを作成").click();
  await button(p, saveManual).waitFor();
}

async function save(p, label, path) {
  const response = p.waitForResponse(path);
  await button(p, label).click();
  return response;
}

for (const scope of ["project", "workflow"]) {
  test(
    "Delayed " + scope + " edits cannot overwrite a newer save",
    async () => {
      await standalone(options, async ({ app, p, q, open }) => {
        const project = scope === "project";
        const editor = project ? quick : manual;
        const label = project ? saveQuick : saveManual;
        const path = project
          ? "**/api/auto.quick.configure"
          : "**/api/auto.configure";
        await open(p);
        if (project) {
          await settings(p);
          // Include edits of an existing profile and first-time workflow setup.
          assert.equal((await save(p, label, path)).status(), 200);
          await p.getByPlaceholder("例　請求書に配送先の住所を追加").waitFor();
          await settings(p);
        } else await createTask(p);
        await open(q);
        if (!project) await q.locator(".taskcard").first().waitFor();
        await settings(q);
        for (const tab of [p, q]) {
          tab.setDefaultTimeout(7000);
          if (!project) await tab.getByText(/詳細設定（役割別モデル/).click();
        }

        const oldEdit = JSON.parse(await editor(p).inputValue());
        const newEdit = JSON.parse(await editor(q).inputValue());
        if (project) {
          oldEdit.permissions.actions["git.push"] = "allow";
          newEdit.permissions.actions["git.push"] = "deny";
        } else {
          oldEdit.maxAttempts = 2;
          newEdit.maxAttempts = 4;
        }
        const draft = JSON.stringify(oldEdit);
        await editor(p).fill(draft);
        await editor(q).fill(JSON.stringify(newEdit));
        const pending = p.waitForRequest(path);
        const release = Promise.withResolvers();
        await p.route(
          path,
          async (r) => {
            await release.promise;
            await r.continue();
          },
          { times: 1 },
        );
        const older = save(p, label, path);
        try {
          await pending;
          assert.equal((await save(q, label, path)).status(), 200);
        } finally {
          release.resolve();
        }
        assert.equal((await older).status(), 400, "stale write was accepted");
        const snapshot = (
          await app.inject({
            method: "POST",
            path: "/api/snapshot",
            headers: {
              host: app.authority,
              authorization: "Bearer " + app.secret,
            },
            payload: {},
          })
        ).json();
        if (project)
          assert.equal(
            snapshot.quick.profile.permissions.actions["git.push"],
            "deny",
          );
        else assert.equal(snapshot.auto.config.maxAttempts, 4);
        const conflict = p.getByRole("alert").filter({ hasText: "編集中" });
        await conflict.waitFor();
        assert.equal(await editor(p).inputValue(), draft);
        assert(await button(p, label).isDisabled());

        // Even editing a stale draft must not silently adopt the new version.
        await editor(p).fill(draft + " ");
        assert(await button(p, label).isDisabled());
        await button(p, "保存済みの設定を読み直す").click();
        const loaded = JSON.parse(await editor(p).inputValue());
        if (project)
          assert.equal(loaded.permissions.actions["git.push"], "deny");
        else assert.equal(loaded.maxAttempts, 4);
        assert.equal((await save(p, label, path)).status(), 200);
      });
    },
  );
}

test("Unfinished settings survive navigation and the test shortcut cannot discard an edit", async () => {
  await standalone(options, async ({ p, open }) => {
    await open(p);
    await settings(p);
    const path = "**/api/auto.quick.configure";
    assert.equal((await save(p, saveQuick, path)).status(), 200);
    await p.getByPlaceholder("例　請求書に配送先の住所を追加").waitFor();
    await createTask(p);
    const value = JSON.parse(await quick(p).inputValue());
    value.permissions.actions["github.pr.merge"] = "deny";
    const draft = JSON.stringify(value);
    await quick(p).fill(draft);
    await p.getByText(/詳細設定（役割別モデル/).click();
    await manual(p).fill('{"unfinished":');
    await button(p, "Journal").click();
    await settings(p);
    assert.equal(await quick(p).inputValue(), draft);
    assert.equal(await manual(p).inputValue(), '{"unfinished":');
    const shortcut = "テストだけ変更";
    assert(await button(p, shortcut).isDisabled());
    assert.equal((await save(p, saveQuick, path)).status(), 200);
    await p.getByPlaceholder("例　請求書に配送先の住所を追加").waitFor();
    await settings(p);
    await p.locator(".setup input").first().fill("node-test");
    const accepted = await (await save(p, shortcut, path)).json();
    assert.equal(accepted.profile.config.test.file, "node-test");
    assert.equal(
      accepted.profile.permissions.actions["github.pr.merge"],
      "deny",
    );
    assert.equal(await manual(p).inputValue(), '{"unfinished":');
  });
});

test("A pending abort retires both live editors but keeps their unsent text", async () => {
  await standalone({}, async ({ p, open }) => {
    let stopping = false;
    await p.route("**/api/snapshot", async (r) => {
      const s = await (await r.fetch()).json();
      if (s.workflow)
        s.runs = [
          {
            workflowId: s.workflow.definition.id,
            taskId: "implement",
            runId: "run-1",
            sessionId: "live",
            seat: "implementer",
            phase: "running",
            abortRequested: Number(stopping),
          },
        ];
      await r.fulfill({ json: s });
    });
    await p.route("**/api/agents.history", (r) => r.fulfill({ json: [] }));
    await open(p);
    await createTask(p);
    await button(p, "作業に戻る").click();
    await p.locator(".inspector summary").click();
    const draft = "review this again";
    await p.locator(".docks textarea").fill(draft);
    assert.equal(await button(p, "送信").count(), 2);
    stopping = true;
    const ready = p.waitForResponse("**/api/snapshot");
    await p.getByTitle("更新").click();
    await ready;
    await p
      .locator(".docks")
      .getByText(/中断を依頼/)
      .waitFor({ timeout: 3000 });
    assert.equal(await button(p, "送信").count(), 0);
    for (const panel of [".inspector", ".docks"]) {
      const text = p.locator(panel + " textarea[readonly]");
      assert.equal(await text.inputValue(), draft);
    }
  });
});

test("A save acknowledgement respects later navigation and clean editors follow the saved settings", async () => {
  await standalone(options, async ({ p, open }) => {
    await open(p);
    await createTask(p);
    const value = JSON.parse(await quick(p).inputValue());
    value.permissions.actions["git.push"] = "deny";
    await quick(p).fill(JSON.stringify(value));
    const path = "**/api/auto.quick.configure";
    const release = Promise.withResolvers();
    await p.route(
      path,
      async (r) => {
        await release.promise;
        await r.continue();
      },
      { times: 1 },
    );
    const pending = p.waitForRequest(path);
    const reply = save(p, saveQuick, path);
    try {
      await pending;
      await button(p, "Journal").click();
      await p.getByRole("heading", { name: "作業記録" }).waitFor();
    } finally {
      release.resolve();
    }
    assert.equal((await reply).status(), 200);
    await p
      .getByRole("status")
      .filter({ hasText: "操作を記録しました" })
      .waitFor();
    assert(await p.getByRole("heading", { name: "作業記録" }).isVisible());
    await settings(p);
    await p.locator('textarea[rows="15"]:enabled').waitFor();
    assert.equal(
      JSON.parse(await quick(p).inputValue()).permissions.actions["git.push"],
      "deny",
    );
  });
});
