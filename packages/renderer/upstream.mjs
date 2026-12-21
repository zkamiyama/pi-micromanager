// Read only Git objects. Do not run, install or merge upstream code.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const pin = JSON.parse(
  readFileSync(new URL("./upstream.json", import.meta.url)),
);
const [, , checkout, ref = "upstream/main"] = process.argv;
if (!checkout)
  throw Error("Usage: npm run renderer:upstream -- /path/to/pi-web [revision]");
const git = (...args) =>
  execFileSync("git", ["--no-replace-objects", "-C", checkout, ...args], {
    encoding: "utf8",
  }).trim();
const rev = (value) => git("rev-parse", "--verify", "--end-of-options", value);
if (rev(pin.tag + "^{commit}") !== pin.commit)
  throw Error("Upstream tag moved");
for (const [file, blob] of Object.entries(pin.files))
  if (rev(pin.commit + ":" + file) !== blob)
    throw Error("Source mismatch: " + file);
const target = rev(ref + "^{commit}");
console.log("Verified", pin.tag, pin.commit, "against", target);
console.log(
  git(
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "--name-status",
    pin.commit,
    target,
    "--",
    ...Object.keys(pin.files),
  ) || "No changes in tracked source files.",
);
