import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { mediaType } from "../packages/renderer/paths.js";
import { readProjectMedia } from "../studio/project-media.mjs";

function repo(t) {
  const root = mkdtempSync(join(tmpdir(), "mm-project-media-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "commit.gpgSign=false",
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        ...args,
      ],
      { cwd: root, encoding: "utf8" },
    ).trim();
  git("init", "-q");
  mkdirSync(join(root, "artifacts", "映像"), { recursive: true });
  const file = (path, data) => writeFileSync(join(root, path), data);
  return { root, git, file };
}

test("Media paths must name a supported file inside the exact artifacts tree", () => {
  for (const path of [
    null,
    ["artifacts/a.mp4"],
    "artifacts",
    "/artifacts/a.mp4",
    "a.mp4",
    "Artifacts/a.mp4",
    "artifacts/../a.mp4",
    "artifacts//a.mp4",
    "artifacts/./a.mp4",
    "artifacts/.git/a.mp4",
    "artifacts/.secret.png",
    "artifacts/x/.png",
    "artifacts/x.png\n",
    "artifacts/a\\b.png",
    "artifacts/x\0.png",
    "artifacts/x.html",
    "artifacts/x.svg",
    "artifacts/x.png?y",
    "artifacts/x.png#fragment",
    "artifacts/%2e%2e/x.png",
    "artifacts/*.png",
    "artifacts/abc.png/png",
    "artifacts/" + "x".repeat(227) + ".png",
  ]) {
    assert.equal(mediaType(path), undefined, String(path));
  }
  assert.equal(mediaType("artifacts/映像/試作 1.WebM"), "video/webm");
  assert.equal(mediaType("artifacts/preview.JPEG"), "image/jpeg");
  assert.equal(mediaType("artifacts/nested/voice.ogg"), "audio/ogg");
});

test("Home reads committed bytes and commit identity, ignoring uncommitted edits and replace refs", async (t) => {
  const { root, git, file } = repo(t);
  const path = "artifacts/映像/試作 1.WebM";
  const bytes = Buffer.from([0, 1, 3, 250, 255, 10, 0]);
  file(path, bytes);
  git("add", ".");
  git("commit", "-qm", "original");
  const commit = git("rev-parse", "HEAD");
  file(path, "worktree");
  file("artifacts/other.webm", "replacement");
  const replacement = git("hash-object", "-w", "artifacts/other.webm");
  git("replace", git("rev-parse", "HEAD:" + path), replacement);
  assert.deepEqual(await readProjectMedia(root, path), {
    bytes,
    mime: "video/webm",
    commit,
  });
  await assert.rejects(readProjectMedia(root, "artifacts/other.webm"), {
    message: "Project media unavailable",
  });
});

test("Media cannot follow symlinks, traverse a parent repository, or expose non-files", async (t) => {
  const { root, git, file } = repo(t);
  file("private.png", "outside");
  symlinkSync("../private.png", join(root, "artifacts/link.png"));
  symlinkSync("..", join(root, "artifacts/up"));
  mkdirSync(join(root, "artifacts/folder.png"));
  file("artifacts/folder.png/a.jpg", "data");
  file("artifacts/data.png", "data");
  git("add", ".");
  git("commit", "-qm", "test");
  const other = join(root, "child");
  mkdirSync(other);
  for (const [dir, path] of [
    [other, "artifacts/data.png"],
    [root, "private.png"],
    [root, "artifacts/link.png"],
    [root, "artifacts/up/private.png"],
    [root, "artifacts/folder.png"],
    [root, "artifacts/../private.png"],
  ]) {
    await assert.rejects(readProjectMedia(dir, path), {
      message: "Project media unavailable",
    });
  }
});

test("Both empty and oversized committed media are refused", async (t) => {
  const { root, git, file } = repo(t);
  file("artifacts/empty.wav", "");
  file("artifacts/large.mp4", Buffer.alloc(16 * 1024 * 1024 + 1));
  git("add", ".");
  git("commit", "-qm", "limits");
  for (const path of ["artifacts/empty.wav", "artifacts/large.mp4"]) {
    await assert.rejects(readProjectMedia(root, path), {
      message: "Project media unavailable",
    });
  }
});
