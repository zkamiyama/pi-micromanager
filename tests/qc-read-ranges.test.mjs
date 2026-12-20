import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Substitute only the file-service transport. Run the actual registered tool
// with the same JSON and byte limits a successful sandbox read would return.
const transport = `
  export const FILE_SERVICE = "";
  export async function sandboxExec(_cwd,_args,_ro,_limits,_signal,input) {
    const {path,offset=1,limit=200}=JSON.parse(input);
    const lines=path==="empty"?[""]:path==="quotes"?['"'.repeat(32000),"end"]:
      path==="utf8"?["文".repeat(18000),"end"]:["alpha","beta","gamma"];
    const text=lines.slice(offset-1,offset-1+limit).join("\\n");
    const stdout=JSON.stringify({firstLine:offset,totalLines:lines.length,text,
      truncated:offset-1+limit<lines.length});
    return {exitCode:0,stdout,stderr:"",truncated:false};
  }
`;
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith("/runtime/production-tools.js") &&
        specifier === "../security/sandbox.js") {
      return { url: "data:text/javascript," + encodeURIComponent(transport), shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const { productionTools } = await import("../dist/runtime/production-tools.js");
hooks.deregister();

function fixture() {
  const ranges = [];
  const tool = productionTools("/work", false, [], {}, () => {}, undefined,
    (...range) => ranges.push(range)).find(t => t.name === "read");
  return { ranges, read: args => tool.execute(args, {}, {}) };
}

test("QC credits only the returned lines and canonical file identity", async () => {
  const { ranges, read } = fixture();
  const result = await read({path:"././src//x.js", offset:2, limit:1});
  const page = JSON.parse(result.output[0].text);
  assert.equal(page.text, "beta");
  assert.equal(page.truncated, true);
  assert.deepEqual(page.cite, {file:"src/x.js", firstLine:2, lastLine:2});
  assert.deepEqual(ranges, [["src/x.js",2,2]]);
});

test("QC receives no read credit for empty files or offsets beyond EOF", async () => {
  const { ranges, read } = fixture();
  for (const args of [{path:"empty"}, {path:"x.js", offset:4}]) {
    await assert.rejects(read(args), /empty|outside/i);
  }
  assert.deepEqual(ranges, []);
});

test("QC cannot cite output clipped by JSON escaping or the Durable byte limit", async () => {
  const { ranges, read } = fixture();
  for (const path of ["quotes", "utf8"]) {
    await assert.rejects(read({path}), /narrow/i);
    assert.deepEqual(ranges, []);
  }
  const result = await read({path:"quotes", offset:2});
  assert.equal(JSON.parse(result.output[0].text).text, "end");
  assert.deepEqual(ranges, [["quotes",2,2]]);
});
