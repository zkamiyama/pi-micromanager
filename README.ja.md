[English](README.md)

# pi-micromanager

> すべてが見える。すべてが聞こえる。どのエージェントにも指示を出せる。認知過負荷へようこそ！

**[Pi Roam](https://pi.dev/roam) のチャットから複数のエージェントに開発を依頼できます。**

目標を伝えるとプランナーが工程を組み、エージェントが手分けして実装します。成果を検証するのは別のエージェントです。質問や承認依頼、完了報告は最初に依頼したチャットに届きます。

[Pi Roam にインストール](#手元で試す) · [クイックスタート](docs/QUICKSTART.md#launch-from-a-roam-conversation) · [最新版](https://github.com/zkamiyama/pi-micromanager/releases/latest)

<p align="center">
  <img src="docs/images/roam-goal-ja.png" width="31%" alt="請求書の PDF 出力とプレビューを新しい目標として入力する画面">
  <img src="docs/images/roam-approval-ja.png" width="31%" alt="依頼したチャットで Home が編集とコミットの許可を求める画面">
  <img src="docs/images/roam-dark-phone-ja.png" width="31%" alt="請求書のデータを確認中の工程と、その結果を待つ後続の工程">
</p>

## 請求書の機能を追加するなら

> 請求書の PDF 出力に対応し、印刷プレビューと自動テストを追加してください。

1. Coding のチャットで送信ボタン横の「新しい目標」を開き、リポジトリを選んで目標を入力します。「計画を作成して実行」で作業が始まります。計画を先に見たいときは「実行前にタスクグラフを確認・編集」を選んでください。
2. 承認を求められたら、チャットで変更内容を確認してください。判断に迷ったら「Home に相談」で背景を聞けます。
3. 「タスクグラフを開く」を押すと工程のつながりが分かります。実行中の工程を選び、ログを見ながら指示を追加したり作業を止めたりできます。

矢印は、どの工程が終わると次の工程に進めるかを示します。品質チェック（QC）で修正を求められると、担当エージェントは再試行の上限まで同じ工程で修正と再提出を繰り返せます。

スワイプか左右の矢印キーで工程を選ぶと、カードが画面の中央に広がります。完了や待機のあと、後続の工程が動き出すと表示も自動で移ります。追従を終えるには「全体表示」を選んでください。

![住所の折り返し処理が品質チェックに合格し、後続のテストへ表示が移ったあと、グラフ全体に戻る様子](docs/images/roam-follow-ja.gif)

*目標の入力欄と承認カードは、Pi Roam の画面部品にサンプルデータを入れて Chromium で撮影しました。実行中のタスクグラフにはテスト用モデルを使っています。GIF は内蔵シミュレーションでの動作です。*

## 手元で試す

Pi Roam だけで使う場合は、Studio の Web サーバーを起動する必要はありません。エージェントの実行と記録の保存を担うローカルプロセスは必要です。接続先の Pi のオーナーは全員、ワークスペース全体を操作できます。信頼できる人だけが管理する Pi を使ってください。

1. Linux または WSL 2 で、Pi Roam と同じユーザーのターミナルを開きます。Node.js 26.15.1 以上と npm を使い、`pi-roam status` で起動を確認します。[Pi Roam を初めて使う場合の手順](roam/README.md#1-prepare-pi-roam)もあります。
2. [配布版の ZIP を検証して展開](docs/INSTALL.md#open-the-offline-demo)するか、ソースを取得します。Pi Roam はこのフォルダーを参照するので、インストール後も移動しないでください。
3. ルートの `package.json` があるディレクトリで次のコマンドを実行します。登録するプラグインの場所を確認して承認してください。接続先の Pi に名前を付けている場合は、1 行目を `npm run roam:setup -- --pi 名前` に置き換えます。

```sh
npm run roam:setup
npm run roam
```

「Micromanager demo ready」と表示されたら、ターミナルを開いたまま Pi Roam で「Micromanager」を選びます。デモではモデルを呼び出しません。日本語で使うには Roam の言語設定で「日本語」を選んでください。

### 実際に作業を依頼する

Ctrl+C でデモを停止し、[Git リポジトリとモデルを設定](docs/INSTALL.md#start-a-live-workspace)します。設定ファイルのパスを自分の環境に合わせて、次のコマンドで起動してください。次回からはこのコマンドだけで起動できます。

```sh
npm run roam -- /absolute/path/to/workspace.json
```

Pi Roam のチャットで「新しい目標」を開きます。エージェントはファイルを変更できます。Micromanager 自体からの請求はありません。モデルはご自身の契約に基づいて利用します。

Studio の画面だけを使う場合は `npm run studio`、両方使う場合は `npm run studio:roam` で起動します。ソースから Studio の画面を使うときは先に `npm run build` を実行してください。[v1.4.13 以前の導入方法](https://github.com/zkamiyama/pi-micromanager/blob/v1.4.13/roam/README.md#install)は異なります。

[モデル設定と記憶](roam/README.md#manage-the-workspace) · [詳細資料](docs/REFERENCE.md) · [トラブル対処](docs/INSTALL.md#stop-restart-and-troubleshoot)
