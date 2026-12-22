// The reference actions and expected observations come from Lean. Compare
// the UI, actual POST body and model input separately, without reading the
// composer's internal state or asking it to classify a successful send.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { run } from "../tests/helpers/review-browser.mjs";

const journeys = execFileSync("lean", ["--run", "UserMedia.lean"], {
  cwd: new URL(".", import.meta.url),
  encoding: "utf8",
})
  .trim()
  .split("\n")
  .map((line) =>
    line.split("|").map((entry) => {
      const [action, state, shared] = entry.split(" ");
      assert.match(shared, /^(true|false)$/);
      return {
        action: action.split(".").at(-1),
        state: state.split(".").at(-1),
        shared: shared === "true",
      };
    }),
  );
assert.equal(journeys.length, 12);

const image = {
  type: "image",
  mimeType: "image/png",
  data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
};
const file = {
  name: "local-only.png",
  mimeType: image.mimeType,
  buffer: Buffer.from(image.data, "base64"),
};
let turns = 0;
await run(
  async ({ p, calls, errors }) => {
    const input = p.locator("#hubInput");
    const preview = p.locator("#previewTray mm-local-preview");
    const attach = p.locator("#previewTray .attachImage");
    const detach = p.locator("#detachImage");
    await p.uncheck("#autoStart");
    await p.waitForSelector("#autoStart:enabled");
    const requests = [];
    p.on("request", (r) => {
      if (r.url().endsWith("/api/plan")) requests.push(r.postDataJSON());
    });

    for (const journey of journeys) {
      if (await preview.count()) await preview.getByRole("button").click();
      let project = "alpha";
      await p.selectOption("#project", project);
      const trace = [];
      const observedStates = [];
      const promisedStates = [];
      const warnings = [];
      for (const { action, state, shared } of journey) {
        trace.push(action);
        const label = trace.join(" → ");
        switch (action) {
          case "preview":
            await p.setInputFiles("#previewFile", file);
            await attach.waitFor();
            break;
          case "attach":
            await attach.click();
            break;
          case "detach":
            await detach.click();
            break;
          case "close":
            await preview.getByRole("button").click();
            break;
          case "switchProject":
            project = project === "alpha" ? "bravo" : "alpha";
            await p.selectOption("#project", project);
            break;
          case "send":
          case "lostReply":
          case "badPlan": {
            const text = action + " " + ++turns;
            await input.fill(text);
            if (action === "lostReply") {
              // Complete the actual server call. Only its response is lost.
              await p.route(
                "**/api/plan",
                async (route) => {
                  const response = await route.fetch();
                  assert.equal(response.status(), 200, label);
                  await route.abort("connectionreset");
                },
                { times: 1 },
              );
            }
            const result =
              action === "lostReply"
                ? p.waitForEvent("requestfailed", (r) =>
                    r.url().endsWith("/api/plan"),
                  )
                : p.waitForResponse("**/api/plan");
            await input.press("Enter");
            const received = await result;
            if (action !== "lostReply")
              assert.equal(
                received.status(),
                action === "badPlan" ? 400 : 200,
                label,
              );
            await p.waitForSelector("#hubInput:not([readonly])");
            const wire = requests.at(-1);
            const call = calls.at(-1);
            const expected = shared ? [image] : undefined;
            assert.equal(wire.text, text, label);
            assert.equal(wire.current, project, label);
            assert.deepEqual(wire.images, expected, label);
            assert.equal(call.input.request, text, label);
            assert.equal(call.input.current, project, label);
            assert.deepEqual(call.images, expected, label);
            assert.ok(!JSON.stringify(call.input).includes(image.data), label);
            if (action !== "send") {
              assert.equal(await input.inputValue(), text, label);
              warnings.push(await p.innerText("#imageSummary"));
            }
            break;
          }
          default:
            throw Error(label);
        }
        assert.equal(requests.length, turns, label);
        assert.equal(calls.length, turns, label);
        observedStates.push([
          await preview.count(),
          await detach.isVisible(),
          (await attach.count()) > 0 && (await attach.isEnabled()),
        ]);
        promisedStates.push([
          Number(state !== "empty"),
          state === "attached",
          state === "localOnly",
        ]);
      }
      // Replay the next turn before reporting an incorrect visual state so a
      // duplicate transmission itself is observable in the counterexample.
      assert.deepEqual(observedStates, promisedStates, trace.join(" → "));
      for (const warning of warnings)
        assert.match(warning, /may have received/);
    }
    assert.deepEqual(errors, []);
  },
  (input) =>
    input.request.startsWith("badPlan ")
      ? { message: "Malformed plan", tasks: [{}] }
      : { message: "Done", tasks: [] },
  "en",
  { semanticMemory: false },
);
console.log(
  `Home image consent: ${journeys.length} Lean / Chromium journeys, ${turns} provider turns`,
);
