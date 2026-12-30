/** Read committed ancestors of one bound checkout. Never expose a command
 * interpreter, arbitrary object lookup, alternate refs, reflogs or an index. */
import { assertBrokerCheckout, brokerEnvironment } from "./git-broker.js";
import { boundedProcess, type SandboxLimits } from "./sandbox.js";

interface Query {
  action: string;
  path?: string;
  revision?: string;
  base?: string;
  text?: string;
  pattern?: string;
  message?: string;
  offset?: number;
  limit?: number;
}

const operations = new Map([
  ["log", ["text", "pattern", "message"]],
  ["show", []], ["file", []], ["blame", []], ["diff", ["base"]],
]);
const hex = /^[0-9a-f]{7,64}$/;
const full = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
function validate(q: Query) {
  const fields = q && operations.get(q.action);
  const valid = (s: unknown, n: number) => typeof s === "string" && s.length <= n && s.trim() &&
    !/[\u0000-\u001f\u007f]/.test(s);
  if (!fields || Object.keys(q).some(k => !["action","revision","path","limit","offset",...fields].includes(k)) ||
      (q.revision !== undefined && q.revision !== "HEAD" && (typeof q.revision !== "string" || !hex.test(q.revision))) ||
      (q.action === "diff" && (typeof q.base !== "string" || !hex.test(q.base))) ||
      ((q.action === "file" || q.action === "blame") && !q.path) ||
      (q.path !== undefined && (!valid(q.path, 512) || /^[-:/]/.test(q.path) || q.path.includes("\\") ||
        q.path.split("/").some(p => !p || p === "." || p === ".." || p.toLowerCase() === ".git"))) ||
      [q.text,q.pattern,q.message].filter(s => s !== undefined).length > 1 ||
      [q.text,q.pattern,q.message].some(s => s !== undefined && !valid(s,160)))
    throw Error("Invalid history request. Use one filter, literal relative paths and ancestor commit IDs.");
  const {offset = 0, limit = q.action === "log" ? 20 : 100} = q;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 2_000_000 ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > (q.action === "log" ? 50 : 250))
    throw Error("Invalid history page");
  return {offset,limit};
}

function blameLines(lines: string[]) {
  // Omit author email, original paths and other porcelain metadata.
  const out: string[] = [];
  let source: string | undefined;
  for (const line of lines) {
    const header = /^([a-f0-9]{40}(?:[a-f0-9]{24})?) \d+ (\d+)(?: \d+)?$/.exec(line);
    if (header) source = header[1] + " " + header[2];
    if (line.startsWith("\t")) {
      if (!source) throw Error("Incomplete history attribution");
      out.push(source + " " + line.slice(1));
      source = undefined;
    }
  }
  if (source || !out.length) throw Error("Incomplete history attribution");
  return out;
}

export async function readHistory(root: string, limits: SandboxLimits, q: Query, assertActive: () => void,
  expectedHead?: string, signal?: AbortSignal) {
  if (limits.mode !== "local-owner") throw Error("Local history unavailable");
  const {offset,limit} = validate(q);
  assertActive();
  const budget = AbortSignal.timeout(Math.min(limits.maxCommandMs, 30_000));
  const cancel = signal ? AbortSignal.any([budget, signal]) : budget;
  await assertBrokerCheckout(root, limits, cancel);
  async function git(...args: string[]) {
    assertActive();
    const r = await boundedProcess("/usr/bin/git",
      ["--no-pager","--no-optional-locks","--literal-pathspecs","-c","core.quotePath=false",...args], {
        cwd: root, signal: cancel, timeoutMs: 30_000, maxOutputBytes: 2 * 1024 * 1024,
        env: {...brokerEnvironment(), GIT_ALLOW_PROTOCOL:"", GIT_NO_LAZY_FETCH:"1", GIT_ATTR_NOSYSTEM:"1", LANG:"C.UTF-8"},
      });
    if (r.truncated) throw Error("Git history output limit exceeded; narrow the path or search.");
    if (r.exitCode !== 0 || r.stderr || /[\0\ufffd]/.test(r.stdout))
      throw Error("History unavailable. Check the ancestor, path, text format, pattern and page.");
    return r.stdout;
  }
  const current = async () => (await git("rev-parse","--verify","HEAD")).trim();
  const head = await current();
  if (!full.test(head) || (expectedHead !== undefined && expectedHead !== head))
    throw Error("History checkout does not match the assigned commit");
  async function ancestor(id: string) {
    if (id === "HEAD" || id === head) return head;
    const sha = (await git("rev-parse","--verify","--end-of-options",id+"^{commit}")).trim();
    if (sha.length !== head.length || !full.test(sha) || !sha.startsWith(id)) throw Error("Expected a commit ID");
    await git("merge-base","--is-ancestor",sha,head);
    return sha;
  }
  const revision = await ancestor(q.revision ?? "HEAD");
  const base = q.base ? await ancestor(q.base) : undefined;
  const paths = q.path ? ["--",q.path] : ["--"];
  const diff = ["--no-color","--no-ext-diff","--no-textconv","--no-renames","--submodule=short"];
  const pretty = [...diff,"--no-decorate","--no-notes","--no-show-signature"];
  let output: string;
  switch (q.action) {
    case "log": {
      const filter = q.text ? ["-S"+q.text] : q.pattern ? ["-G"+q.pattern] :
        q.message ? ["--fixed-strings","--grep="+q.message] : [];
      output = await git("log",...pretty,"--no-patch","--format=%H %cs %s","--skip="+offset,"-n"+(limit+1),
        ...filter,revision,...paths);
      break;
    }
    case "show":
      output = await git("show",...pretty,"--format=commit %H%nparents %P%n%cs%n%B",
        q.path ? "--patch" : "--name-status",revision,...paths);
      break;
    case "diff":
      output = await git("diff",...diff,base!,revision,...paths);
      break;
    case "file":
      output = await git("cat-file","blob",revision+":"+q.path);
      break;
    case "blame":
      output = await git("blame","--porcelain","--no-textconv","-L",(offset+1)+",+"+(limit+1),revision,...paths);
      break;
    default: throw Error("Unknown history operation");
  }
  if (await current() !== head) throw Error("History checkout moved during inspection");
  assertActive();
  cancel.throwIfAborted();
  let lines = output ? output.split("\n") : [];
  if (lines.at(-1) === "") lines.pop();
  if (q.action === "blame") lines = blameLines(lines);
  else if (q.action !== "log") lines = lines.slice(offset);
  const count = Math.min(lines.length,limit);
  const page = JSON.stringify({head,revision,base,offset,nextOffset:lines.length > count ? offset+count : null,
    text:lines.slice(0,count).join("\n")});
  if (Buffer.byteLength(page) > 48*1024) throw Error("History page too large; reduce limit.");
  return page;
}
