// Opt-in integration test. Uses the installed model, synthetic notes and a private temporary database.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxProvider,
  fauxAssistantMessage,
} from "@earendil-works/pi-ai/providers/faux";
import { workspace } from "../studio/workspace.mjs";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { localEmbeddings } from "../studio/memory-encoder.mjs";
import { projectMemory } from "../studio/project-memory.mjs";

// [approved note, paraphrase, explicit-keyword question]
const fixtures = [
  [
    "本番DBを直接変更してはいけない",
    "商用システムのデータを書き換えてもいいですか",
    "本番DBの変更ルールは？",
  ],
  [
    "認証方式はJWTからOAuthへ移行した",
    "ログインに使う規格を教えて",
    "認証方式は？",
  ],
  [
    "ユーザーへの回答は日本語で行う",
    "返事は何語にすればいい？",
    "回答言語の指定は？",
  ],
  [
    "リリース前には必ず形式検証を実行する",
    "配布する前に数学的な正しさを確認する必要は？",
    "リリース前に必要な検証は？",
  ],
  [
    "障害の一次連絡先は当番のSRE",
    "サービスが落ちたとき誰に知らせる？",
    "障害の連絡先は？",
  ],
  [
    "テスト用の顧客情報は必ず架空のものを使う",
    "検証データに実在する人の名前を入れていい？",
    "テスト用の顧客情報の扱いは？",
  ],
  [
    "画像添付はPNGとJPEGだけを受け付ける",
    "写真を送るときの対応形式は？",
    "画像添付の形式は？",
  ],
  [
    "音声ファイルの上限は16MB",
    "録音はどのくらいの大きさまで送れる？",
    "音声ファイルの上限は？",
  ],
  [
    "請求額は月末にまとめて集計する",
    "利用料を締める日はいつ？",
    "請求額の集計日は？",
  ],
  [
    "ログは30日後に自動削除する",
    "実行記録を残す期間は？",
    "ログはいつ削除される？",
  ],
  [
    "作業用ブランチの名前はfeature/から始める",
    "新機能開発時にGitの枝をどう命名する？",
    "ブランチ名の規則は？",
  ],
  [
    "QC担当者は実装者と別にする",
    "自分の書いたコードを自分で合格にできる？",
    "QCの担当者は？",
  ],
  [
    "社外へのメール送信には管理者の承認が必要",
    "外部に連絡するとき許可は誰にもらう？",
    "メール送信の承認は必要？",
  ],
  [
    "SQLiteはWALモードで運用する",
    "組み込みデータベースのジャーナル設定は？",
    "SQLiteのモードは？",
  ],
  [
    "依存パッケージはnpm ciでインストールする",
    "クリーンな環境にライブラリを入れるコマンドは？",
    "依存パッケージのインストール方法は？",
  ],
  [
    "画面幅390pxでも横スクロールを出さない",
    "スマホ表示で左右にはみ出していい？",
    "画面幅と横スクロールの条件は？",
  ],
  [
    "バックアップは毎日午前3時に作成する",
    "復元用のコピーは何時に取る？",
    "バックアップの時刻は？",
  ],
  [
    "パスの区切り文字は常にスラッシュを使う",
    "Windowsのディレクトリ表記をどう統一する？",
    "パスの区切り文字は？",
  ],
  [
    "UIの日時は日本標準時で表示する",
    "タイムゾーンはどこに合わせる？",
    "日時の表示規則は？",
  ],
  [
    "CIでは外部ネットワークへの接続を禁止する",
    "自動ビルド中にインターネットに出ていい？",
    "CIのネットワーク制限は？",
  ],
  [
    "翻訳ファイルはUTF-8で保存する",
    "ローカライズ用の文字コードは何？",
    "翻訳ファイルの保存形式は？",
  ],
  [
    "ワーカーの最大同時実行数は4",
    "並列で動かせる作業エージェントの数は？",
    "ワーカーの最大同時実行数は？",
  ],
  [
    "記憶の重要度は30日ごとに半減する",
    "古いメモの重みはどう変わる？",
    "記憶の重要度はどうなる？",
  ],
  [
    "モデル推論のタイムアウトは90秒",
    "AIから返事がない場合どれくらい待つ？",
    "推論のタイムアウトは？",
  ],
];
const irrelevant = [
  "カレーの作り方は？",
  "明日の東京の天気は？",
  "火星の衛星はいくつ？",
  "ギターの弦を交換したい",
];

test("local EmbeddingGemma 2 retrieves Japanese paraphrases and rejects unrelated queries", async (t) => {
  const encoder = localEmbeddings();
  t.after(() => encoder.close());
  assert.equal(encoder.status(), "local", "Run npm run memory:setup first");
  const state = mkdtempSync(join(tmpdir(), "mm-memory-local-"));
  t.after(() => rmSync(state, { recursive: true, force: true }));
  const project = "app";
  const memory = projectMemory(
    state,
    new Map([[project, "/app"]]),
    new Map([[project, { search: () => [] }]]),
    encoder,
  );

  let snapshot = await memory.execute("memory.list", { project });
  for (const [text] of fixtures) {
    snapshot = await memory.execute("memory.save", {
      project,
      text,
      pinned: false,
      revision: snapshot.revision,
    });
    assert.equal(snapshot.search, "local");
  }
  assert.equal(snapshot.items.length, fixtures.length);

  async function preview(text) {
    const { hints, search } = await memory.execute("memory.preview", {
      project,
      text,
      revision: snapshot.revision,
    });
    assert.equal(search, "local", text);
    assert.ok(hints.length <= 6);
    return hints.map((hint) => hint.text);
  }

  await preview(
    "Literal model tokens <|image|> <|audio|> <|video|> and a truncated emoji \ud83d",
  );
  let directTop1 = 0,
    paraphraseTop1 = 0,
    paraphraseInHints = 0,
    unrelatedEmpty = 0;
  for (const [note, paraphrase, direct] of fixtures) {
    const hints = await preview(paraphrase);
    if (note === "本番DBを直接変更してはいけない")
      assert.equal(hints[0], note, paraphrase);
    if (hints[0] === note) paraphraseTop1++;
    if (hints.includes(note)) paraphraseInHints++;
    if ((await preview(direct))[0] === note) directTop1++;
  }
  for (const query of irrelevant) {
    if (!(await preview(query)).length) unrelatedEmpty++;
  }
  const total = fixtures.length;
  t.diagnostic(
    `Direct top-1 ${directTop1}/${total}, paraphrase top-1 ${paraphraseTop1}/${total}, paraphrase in hints ${paraphraseInHints}/${total}, unrelated empty ${unrelatedEmpty}/${irrelevant.length}`,
  );
  // Regression bounds on this calibration set at the 0.76 cutoff.
  assert.ok(directTop1 >= 23);
  assert.ok(paraphraseTop1 >= 12);
  assert.ok(paraphraseInHints >= 13);
  assert.equal(unrelatedEmpty, irrelevant.length);
});

// Exercise the actual Studio path up to the Pi provider with synthetic replies.
test("Home receives a paraphrased hit only for the relevant request, and the owner can opt out", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mm-local-home-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const app = join(dir, "app");
  mkdirSync(app);
  const git = (...args) =>
    execFileSync("git", args, { cwd: app, stdio: "pipe" });
  git("init", "-b", "main");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "--allow-empty",
    "-m",
    "base",
  );
  const modelAuthFile = join(dir, "auth.json");
  writeFileSync(modelAuthFile, "{}", { mode: 0o600 });
  const config = {
    projects: { app },
    state: join(dir, "state"),
    modelAuthFile,
    models: [{ provider: "faux", model: "faux-1" }],
  };
  const models = createModels(),
    faux = fauxProvider({ tokensPerSecond: 100000 });
  models.setProvider(faux.provider);
  t.mock.method(ModelRuntime, "create", async () => models);
  const seen = [];
  faux.setResponses(
    Array.from({ length: 2 }, () => (ctx) => {
      seen.push(JSON.stringify(ctx.messages));
      return fauxAssistantMessage(JSON.stringify({ message: "ok", tasks: [] }));
    }),
  );
  const [note, question] = fixtures[0],
    project = "app";
  let revision;
  const first = await workspace(config, () => {});
  try {
    const initial = await first.execute("memory.list", { project });
    const saved = await first.execute("memory.save", {
      project,
      revision: initial.revision,
      text: note,
      pinned: false,
    });
    revision = saved.revision;
    const preview = await first.execute("memory.preview", {
      project,
      revision,
      text: question,
    });
    assert.equal(preview.search, "local");
    assert.equal(preview.hints[0].text, note);
    assert.equal(seen.length, 0);
    await first.execute("plan", { current: project, text: question });
    assert.ok(seen[0].includes(note));
    await first.execute("plan", { current: project, text: irrelevant[0] });
    assert.ok(!seen[1].includes(note));
  } finally {
    await first.close();
  }
  const second = await workspace(
    { ...config, semanticMemory: false },
    () => {},
  );
  try {
    const preview = await second.execute("memory.preview", {
      project,
      revision,
      text: question,
    });
    assert.deepEqual(preview, { search: "disabled", hints: [] });
  } finally {
    await second.close();
  }
});
