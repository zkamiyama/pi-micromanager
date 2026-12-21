import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { execFileSync } from "node:child_process";

test("The installation entry points follow the stable tag and its checked ZIP", () => {
  const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
  const intro = read("README.md").split("\n## ")[0];
  const install = read("docs/INSTALL.md").split("## Start a live workspace")[0];
  for (const source of [intro, install]) {
    assert.ok(source.includes("https://github.com/zkamiyama/pi-micromanager/releases/latest"));
    assert.doesNotMatch(source, /alpha|\/releases\/(tag|download)\//i);
  }
  const script = install.split("```sh\n")[1].split("```")[0];
  const release = read(".github/workflows/release-stable.yml");
  assert.match(release, /tag="v\$VERSION"/);
  assert.match(release, /archive="pi-micromanager-\$VERSION.zip"/);
  assert.match(release, /gh release create .*--latest/);
  assert.match(install, /git clone --branch "\$tag"/);
  for (const version of [JSON.parse(read("package.json")).version, "12.34.56"]) {
    const archive = "pi-micromanager-" + version + ".zip";
    const result = execFileSync("sh", ["-ec", `
      awk() { printf 'checksum  %s\\n' "$ARCHIVE" | command awk "$1"; }
      sha256sum() { test "$*" = '-c SHA256SUMS'; }
      unzip() { test "$1" = "$ARCHIVE"; }
      cd() { printf '%s' "$1"; }
      ${script}
    `], { env: { ...process.env, ARCHIVE: archive }, encoding: "utf8" });
    assert.equal(result, archive.slice(0, -4));
  }
});
